# Rex V. Bogani — Portfolio Website

A responsive, single-page personal portfolio using plain HTML, CSS, and JavaScript.

## Project files
- `index.html` — page content and metadata
- `styles.css` — layout, colors, and responsive styles
- `script.js` — navigation and interaction behavior
- `assets/` — images and other static assets
- `worker/` — Cloudflare Worker contact API and tests
- `wrangler.toml` — Worker configuration

## Run locally
- Open `index.html` directly in a browser, or
- Use VS Code Live Server.

## Content
The portfolio is based on Rex Bogani's CV and includes his work experience, education, technical skills, and selected projects including travel, HRIS, water-refilling operations, and point-of-sale systems.

## Optional Turnstile contact API
The public portfolio currently uses direct email, Messenger, and phone links; it does not display a contact form. An optional Cloudflare Worker API is included in case a Turnstile-protected form is added later. It verifies tokens server-side and can send email through Resend. The Turnstile secret and Resend API key stay on the Worker and must never be committed.

1. Create a Turnstile widget for `rexbogani123.github.io` and verify a sender domain in Resend.
2. Install Wrangler and authenticate with Cloudflare (`npm install --save-dev wrangler`, then `npx wrangler login`).
3. Set the Worker bindings without putting values in source control:
   - `npx wrangler secret put TURNSTILE_SECRET_KEY`
   - `npx wrangler secret put TURNSTILE_SITE_KEY`
   - `npx wrangler secret put RESEND_API_KEY`
   - `npx wrangler secret put RESEND_FROM_EMAIL` (use a sender address verified in Resend)
4. Deploy the API with `npx wrangler deploy`. `CONTACT_ALLOWED_ORIGIN` and `CONTACT_RECIPIENT` are configured in `wrangler.toml`; update them if the site origin or recipient changes.
5. For local Worker development, copy `.dev.vars.example` to `.dev.vars` and replace the Turnstile placeholders. For local email delivery, add `RESEND_API_KEY` and `RESEND_FROM_EMAIL` to `.dev.vars` privately; `.dev.vars` is git-ignored.

The optional API validates fields and request size, checks the request origin and Turnstile hostname/action, uses restrictive CORS, and returns security headers. It is not called by the current page.

## Deployment
Upload `index.html`, `styles.css`, `script.js`, and the `assets/` folder to GitHub Pages. The optional Worker does not need to be deployed for the current link-based contact section. No frontend build step or database is required.

The GitHub Pages portfolio is available at:

https://rexbogani123.github.io/rex-villanueva-portfolio/
