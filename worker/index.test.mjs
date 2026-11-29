import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import worker from './index.mjs';

const allowedOrigin = 'https://rexbogani123.github.io';
const env = {
  CONTACT_ALLOWED_ORIGIN: allowedOrigin,
  CONTACT_RECIPIENT: 'rex.bogani91@gmail.com',
  TURNSTILE_SITE_KEY: 'public-site-key',
  TURNSTILE_SECRET_KEY: 'private-secret',
  RESEND_API_KEY: 'private-resend-key',
  RESEND_FROM_EMAIL: 'Rex Bogani <contact@example.com>',
};
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeRequest(path, { method = 'GET', origin = allowedOrigin, body } = {}) {
  const headers = {};
  if (origin) {
    headers.Origin = origin;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  return new Request(`https://worker.example${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function validMessage(overrides = {}) {
  return {
    name: 'Rex Bogani',
    email: 'client@example.com',
    message: 'Please help build a booking website.',
    website: '',
    turnstileToken: 'challenge-token',
    ...overrides,
  };
}

test('serves the public Turnstile site key only to the configured site origin', async () => {
  const response = await worker.fetch(makeRequest('/api/config'), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { siteKey: 'public-site-key' });
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), allowedOrigin);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('rejects requests from other origins before calling external services', async () => {
  globalThis.fetch = async () => {
    assert.fail('Unexpected external request');
  };

  const response = await worker.fetch(makeRequest('/api/config', { origin: 'https://attacker.example' }), env);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
});

test('does not send email when Turnstile rejects the submitted token', async () => {
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    assert.match(String(url), /siteverify$/);
    return Response.json({ success: false });
  };

  const response = await worker.fetch(makeRequest('/api/contact', {
    method: 'POST',
    body: validMessage(),
  }), env);

  assert.equal(response.status, 400);
  assert.equal(calls, 1);
  assert.deepEqual(await response.json(), { error: 'Verification failed. Please try again.' });
});

test('rejects a valid token issued for another hostname or action', async () => {
  for (const challenge of [
    { success: true, hostname: 'attacker.example', action: 'contact' },
    { success: true, hostname: 'rexbogani123.github.io', action: 'other' },
  ]) {
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return Response.json(challenge);
    };

    const response = await worker.fetch(makeRequest('/api/contact', {
      method: 'POST',
      body: validMessage(),
    }), env);

    assert.equal(response.status, 400);
    assert.equal(calls, 1);
  }
});

test('sends a validated message only after site, action, and token verification', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith('/siteverify')) {
      const submitted = options.body;
      assert.equal(submitted.get('secret'), env.TURNSTILE_SECRET_KEY);
      assert.equal(submitted.get('response'), 'challenge-token');
      return Response.json({
        success: true,
        hostname: 'rexbogani123.github.io',
        action: 'contact',
      });
    }

    assert.equal(String(url), 'https://api.resend.com/emails');
    assert.equal(options.headers.Authorization, `Bearer ${env.RESEND_API_KEY}`);
    return new Response(null, { status: 200 });
  };

  const response = await worker.fetch(makeRequest('/api/contact', {
    method: 'POST',
    body: validMessage(),
  }), env);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(calls.length, 2);
  const email = JSON.parse(calls[1].options.body);
  assert.deepEqual(email.to, [env.CONTACT_RECIPIENT]);
  assert.equal(email.reply_to, 'client@example.com');
  assert.match(email.text, /Please help build a booking website\./);
});

test('rejects oversized or malformed form data without contacting providers', async () => {
  globalThis.fetch = async () => {
    assert.fail('Unexpected external request');
  };

  const oversized = await worker.fetch(makeRequest('/api/contact', {
    method: 'POST',
    body: validMessage({ message: 'x'.repeat(10001) }),
  }), env);
  assert.equal(oversized.status, 413);

  const invalidFields = await worker.fetch(makeRequest('/api/contact', {
    method: 'POST',
    body: validMessage({ email: 'not-an-email' }),
  }), env);
  assert.equal(invalidFields.status, 400);
});
