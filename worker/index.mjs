const MAX_BODY_BYTES = 10_000;
const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const RESEND_URL = 'https://api.resend.com/emails';

function jsonResponse(payload, status, requestOrigin, allowedOrigin) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    Vary: 'Origin',
  });

  if (requestOrigin === allowedOrigin) {
    headers.set('Access-Control-Allow-Origin', allowedOrigin);
    headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type');
    headers.set('Access-Control-Max-Age', '600');
  }

  return new Response(JSON.stringify(payload), { status, headers });
}

function isValidMessage(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return false;
  }

  const { name, email, message, turnstileToken } = input;
  return typeof name === 'string'
    && name.trim().length > 0
    && name.trim().length <= 100
    && !/[\u0000-\u001f\u007f]/.test(name)
    && typeof email === 'string'
    && email.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    && typeof message === 'string'
    && message.trim().length >= 10
    && message.length <= 5000
    && typeof input.website === 'string'
    && input.website.length === 0
    && typeof turnstileToken === 'string'
    && turnstileToken.length > 0
    && turnstileToken.length <= 2048;
}

async function readBoundedBody(request) {
  if (!request.body) {
    return '';
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    totalBytes += value.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(bytes);
}

async function verifyTurnstile(token, request, env) {
  const formData = new FormData();
  formData.set('secret', env.TURNSTILE_SECRET_KEY);
  formData.set('response', token);

  const remoteIp = request.headers.get('CF-Connecting-IP');
  if (remoteIp) {
    formData.set('remoteip', remoteIp);
  }

  let response;
  try {
    response = await fetch(SITEVERIFY_URL, { method: 'POST', body: formData });
  } catch {
    return { available: false, verified: false };
  }

  if (!response.ok) {
    return { available: false, verified: false };
  }

  let result;
  try {
    result = await response.json();
  } catch {
    return { available: false, verified: false };
  }

  let expectedHostname;
  try {
    expectedHostname = new URL(env.CONTACT_ALLOWED_ORIGIN).hostname;
  } catch {
    return { available: false, verified: false };
  }

  return {
    available: true,
    verified: result.success === true
      && result.hostname === expectedHostname
      && result.action === 'contact',
  };
}

async function sendEmail(message, env) {
  let response;
  try {
    response = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.RESEND_FROM_EMAIL,
        to: [env.CONTACT_RECIPIENT],
        reply_to: message.email.trim(),
        subject: 'New portfolio contact request',
        text: `Name: ${message.name.trim()}\nEmail: ${message.email.trim()}\n\n${message.message.trim()}`,
      }),
    });
  } catch {
    return false;
  }

  return response.ok;
}

export default {
  async fetch(request, env) {
    const requestOrigin = request.headers.get('Origin');
    const allowedOrigin = env.CONTACT_ALLOWED_ORIGIN;
    if (!allowedOrigin || requestOrigin !== allowedOrigin) {
      return jsonResponse({ error: 'Request origin is not allowed.' }, 403, requestOrigin, allowedOrigin);
    }

    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': allowedOrigin,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '600',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          Vary: 'Origin',
        },
      });
    }

    if (url.pathname === '/api/config' && request.method === 'GET') {
      if (!env.TURNSTILE_SITE_KEY) {
        return jsonResponse({ error: 'Contact form is not configured.' }, 503, requestOrigin, allowedOrigin);
      }

      return jsonResponse({ siteKey: env.TURNSTILE_SITE_KEY }, 200, requestOrigin, allowedOrigin);
    }

    if (url.pathname !== '/api/contact') {
      return jsonResponse({ error: 'Not found.' }, 404, requestOrigin, allowedOrigin);
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed.' }, 405, requestOrigin, allowedOrigin);
    }

    if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
      return jsonResponse({ error: 'Content-Type must be application/json.' }, 415, requestOrigin, allowedOrigin);
    }

    const contentLength = Number(request.headers.get('Content-Length') || 0);
    if (contentLength > MAX_BODY_BYTES) {
      return jsonResponse({ error: 'Message is too large.' }, 413, requestOrigin, allowedOrigin);
    }

    let rawBody;
    try {
      rawBody = await readBoundedBody(request);
    } catch {
      return jsonResponse({ error: 'Could not read the request.' }, 400, requestOrigin, allowedOrigin);
    }

    if (rawBody === null) {
      return jsonResponse({ error: 'Message is too large.' }, 413, requestOrigin, allowedOrigin);
    }

    let message;
    try {
      message = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: 'Request body must be valid JSON.' }, 400, requestOrigin, allowedOrigin);
    }

    if (!isValidMessage(message)) {
      return jsonResponse({ error: 'Check the form fields and try again.' }, 400, requestOrigin, allowedOrigin);
    }

    if (!env.TURNSTILE_SECRET_KEY || !env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL || !env.CONTACT_RECIPIENT) {
      return jsonResponse({ error: 'Contact service is not configured.' }, 503, requestOrigin, allowedOrigin);
    }

    const verification = await verifyTurnstile(message.turnstileToken, request, env);
    if (!verification.available) {
      return jsonResponse({ error: 'Verification service is temporarily unavailable.' }, 503, requestOrigin, allowedOrigin);
    }
    if (!verification.verified) {
      return jsonResponse({ error: 'Verification failed. Please try again.' }, 400, requestOrigin, allowedOrigin);
    }

    if (!await sendEmail(message, env)) {
      return jsonResponse({ error: 'Message delivery is temporarily unavailable.' }, 502, requestOrigin, allowedOrigin);
    }

    return jsonResponse({ ok: true }, 200, requestOrigin, allowedOrigin);
  },
};
