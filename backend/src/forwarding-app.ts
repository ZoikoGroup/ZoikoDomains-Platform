import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import type { ForwardingService } from './services/forwarding-service.js';
import {
  CONTACT_FORM_PATH,
  CONTACT_FORM_TOKEN_PLACEHOLDER,
  contactHostKey,
  type ContactFormFields,
  type SiteContactService,
} from './services/site-contact-form.js';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function parkedPageHtml(domainName: string, appUrl: string): string {
  const d = esc(domainName);
  const base = appUrl.replace(/\/$/, '');
  const search = `${base}/domains/search?q=${encodeURIComponent(domainName.split('.')[0] ?? domainName)}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${d} - registered with Zoiko Domains</title>
<style>
  *{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f7f2;color:#171717;padding:24px}
  .card{max-width:560px;width:100%;background:#fff;border:1px solid #e5e5e5;border-radius:16px;padding:40px 32px;text-align:center;
  box-shadow:0 8px 30px rgba(0,0,0,.05)}
  .tag{display:inline-block;background:#D8EC36;color:#181a15;font-size:12px;font-weight:600;letter-spacing:.04em;
  text-transform:uppercase;border-radius:999px;padding:4px 12px}
  h1{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:clamp(22px,5vw,32px);margin:18px 0 8px;word-break:break-all}
  p{color:#525252;line-height:1.6;margin:0 0 6px}
  .actions{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:24px}
  a.btn{display:inline-block;padding:11px 18px;border-radius:9px;font-weight:600;font-size:14px;text-decoration:none}
  a.primary{background:#181a15;color:#D8EC36}a.secondary{border:1px solid #d4d4d4;color:#171717}
  footer{margin-top:28px;font-size:12px;color:#a3a3a3}
</style>
</head>
<body>
<main class="card">
  <span class="tag">Parked domain</span>
  <h1>${d}</h1>
  <p>This domain is registered with Zoiko Domains and has not been set up yet.</p>
  <p>If it is yours, sign in to connect a website, email or forwarding.</p>
  <div class="actions">
    <a class="btn primary" href="${esc(base)}/domains">Manage this domain</a>
    <a class="btn secondary" href="${esc(search)}">Find a similar domain</a>
  </div>
  <footer>Zoiko Domains</footer>
</main>
</body>
</html>`;
}

/** The page a visitor sees after sending (or failing to send) the contact form. */
function contactResultHtml(ok: boolean, message: string): string {
  const back = "/";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${ok ? 'Message sent' : 'Message not sent'}</title></head>
<body style="font-family:system-ui,sans-serif;padding:40px;max-width:560px;margin:0 auto;color:#525252">
<h1 style="color:#171717;font-size:20px">${ok ? 'Message sent' : 'Message not sent'}</h1>
<p>${esc(message)}</p>
<p><a href="${back}" style="color:#171717">Back to the website</a></p></body></html>`;
}

const notServedHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<title>Not configured</title></head><body style="font-family:system-ui,sans-serif;padding:40px;color:#525252">
<h1 style="color:#171717;font-size:20px">This address is not configured</h1>
<p>No forwarding rule or parked page exists for this host.</p></body></html>`;

const unavailableHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Website unavailable</title></head>
<body style="font-family:system-ui,sans-serif;padding:40px;color:#525252">
<h1 style="color:#171717;font-size:20px">This website is not available</h1>
<p>If you own this domain, please contact Zoiko Domains support.</p></body></html>`;

/**
 * Public server for forwarded and parked domains. Every request is decided by its Host header.
 * Runs on its own port; put Caddy (deploy/Caddyfile.forwarding) in front for HTTPS.
 */
export function buildForwardingApp(
  forwarding: ForwardingService,
  opts: { logger?: boolean; rateLimit?: { max: number; windowMs: number }; contact?: SiteContactService } = {},
): FastifyInstance {
  // No proxy trust: Caddy passes the visitor's Host header unchanged, and X-Forwarded-* from
  // the internet must never decide which domain's redirect is served (cache poisoning).
  const app = Fastify({ logger: opts.logger ?? false });

  // Lightweight per-visitor rate limit. This public app fans a cache-miss out to several DB
  // lookups, so a flood of unique Host headers can both load the DB and evict the lookup cache.
  // Defence-in-depth only — pair with Caddy `rate_limit` at the edge for a hard guarantee.
  const rl = opts.rateLimit ?? { max: 300, windowMs: 60_000 };
  const rlBuckets = new Map<string, { count: number; resetAt: number }>();
  // Keyed on the visitor IP recorded by the front proxy — used ONLY for rate limiting, never for
  // domain resolution — so limits are per-visitor instead of collapsing onto the single proxy IP.
  const rlKey = (req: { headers: Record<string, unknown>; ip: string }): string => {
    const xff = String(req.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim();
    const xri = String(req.headers['x-real-ip'] ?? '').trim();
    return xff || xri || req.ip || 'unknown';
  };
  app.addHook('onRequest', async (req, reply) => {
    if (req.url === '/_zoiko/health') return;
    const now = Date.now();
    if (rlBuckets.size > 20_000) for (const [k, v] of rlBuckets) if (v.resetAt <= now) rlBuckets.delete(k);
    const key = rlKey(req);
    let b = rlBuckets.get(key);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + rl.windowMs };
      rlBuckets.set(key, b);
    }
    b.count += 1;
    if (b.count > rl.max) {
      return reply
        .status(429)
        .header('Retry-After', String(Math.max(1, Math.ceil((b.resetAt - now) / 1000))))
        .type('text/plain')
        .send('Too many requests');
    }
  });

  app.get('/_zoiko/health', async () => ({ ok: true }));

  // The contact form of a published website posts here (see SiteContactService). Plain form data, small.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 16 * 1024 }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });
  const contactReply = (reply: FastifyReply, status: number, ok: boolean, message: string) =>
    reply
      .status(status)
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .header('X-Robots-Tag', 'noindex')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'")
      .send(contactResultHtml(ok, message));
  app.post(CONTACT_FORM_PATH, async (req, reply) => {
    const host = String(req.headers.host ?? '');
    const contact = opts.contact;
    if (!contact) return reply.status(404).type('text/plain').send('Not found');
    // A browser always says where a form came from; a different website must not post for this one.
    const origin = String(req.headers.origin ?? '');
    if (origin && origin !== 'null') {
      let originHost = '';
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = '';
      }
      if (contactHostKey(originHost) !== contactHostKey(host)) {
        return contactReply(reply, 403, false, 'This form can only be sent from the website itself.');
      }
    }
    const raw = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    const fields: ContactFormFields = {
      name: str(raw.name), email: str(raw.email), message: str(raw.message), website: str(raw.website), t: str(raw.t),
    };
    const result = await contact.submit(host, fields, rlKey(req)).catch((err) => {
      req.log.error({ err }, 'contact form failed');
      return null;
    });
    if (!result) return contactReply(reply, 503, false, 'Your message could not be sent. Please try again later.');
    if (!result.ok) return contactReply(reply, result.status, false, result.message);
    return contactReply(reply, 200, true, 'Thank you. Your message has been sent to the owner of this website.');
  });

  // Caddy `on_demand_tls { ask ... }`: 200 lets Caddy fetch a certificate for this host.
  app.get<{ Querystring: { domain?: string } }>('/_zoiko/tls-check', async (req, reply) => {
    const ok = req.query.domain ? await forwarding.servesHost(req.query.domain) : false;
    return reply.status(ok ? 200 : 404).send(ok ? 'ok' : 'not served');
  });

  app.all('/*', async (req, reply) => {
    const host = String(req.headers.host ?? '');
    reply.header('Vary', 'Host');
    const decision = await forwarding.resolve(host, req.url).catch((err) => {
      req.log.error({ err }, 'forwarding lookup failed');
      return 'error' as const;
    });
    if (decision === 'error') {
      return reply.status(503).header('Retry-After', '30').type('text/plain').send('Temporarily unavailable');
    }
    if (!decision) return reply.status(404).type('text/html; charset=utf-8').send(notServedHtml);
    if (decision.kind === 'redirect') {
      return reply
        .status(decision.status)
        .header('Location', decision.location)
        .header('Cache-Control', decision.status === 301 ? 'public, max-age=3600' : 'no-store')
        .header('X-Robots-Tag', 'noindex')
        .send();
    }
    if (decision.kind === 'unavailable') {
      // Same wording for every reason (hold, suspension, account or blocklist), and never cached.
      return reply
        .status(403)
        .type('text/html; charset=utf-8')
        .header('Cache-Control', 'no-store')
        .header('X-Robots-Tag', 'noindex')
        .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'")
        .send(unavailableHtml);
    }
    // Caddy tells us which scheme the visitor used. It is trusted only for this, never to pick the host.
    const scheme = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]!.trim().toLowerCase();
    if (decision.kind === 'site' && scheme === 'http') {
      // A published website is only shown over HTTPS (its certificate is issued on the first visit).
      const bareHost = host.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
      return reply
        .status(308)
        .header('Location', `https://${bareHost}${req.url}`)
        .header('Cache-Control', 'public, max-age=3600')
        .send();
    }
    if (decision.kind === 'site') {
      // A customer's published website: indexable, short browser cache so edits show quickly,
      // and the same strict policy as the parked page (no scripts; inline styles and data images only).
      // Browsers then keep using HTTPS for 180 days. Not applied to subdomains, which may be used for other things.
      if (scheme === 'https') reply.header('Strict-Transport-Security', 'max-age=15552000');
      // A page with a contact form gets a fresh signed token and may submit to its own address only;
      // every other page keeps `form-action 'none'`.
      const hasForm = decision.html.includes(CONTACT_FORM_TOKEN_PLACEHOLDER);
      const html =
        hasForm && opts.contact
          ? decision.html.split(CONTACT_FORM_TOKEN_PLACEHOLDER).join(opts.contact.issueToken(host))
          : decision.html;
      return reply
        .status(200)
        .type('text/html; charset=utf-8')
        .header('Cache-Control', 'public, max-age=60')
        .header(
          'Content-Security-Policy',
          `default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action ${hasForm && opts.contact ? "'self'" : "'none'"}`,
        )
        .header('X-Content-Type-Options', 'nosniff')
        .send(html);
    }
    return reply
      .status(200)
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'public, max-age=300')
      .header('X-Robots-Tag', 'noindex')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'")
      .send(parkedPageHtml(decision.domainName, forwarding.appUrl));
  });

  return app;
}
