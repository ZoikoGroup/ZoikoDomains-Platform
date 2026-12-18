import { isSafeStarterLink, type StarterPageContent } from '@zoiko/shared';
import { DEFAULT_ACCENT } from './starter-page-templates.js';

/**
 * Turns a saved starter page into the HTML visitors receive: one self-contained page with inline
 * styles and inline icons, no scripts, no forms and no outside files. Every customer-supplied
 * string is escaped, links and colours are checked again here, and the contact email is never
 * written into the page as plain text (see `contactLink`).
 */

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Every character as a numeric entity: browsers read it normally, simple address harvesters do not. */
const entities = (s: string) => [...s].map((c) => `&#${c.codePointAt(0)};`).join('');

/** Small outline icons, drawn inline so the page needs no image files. */
const ICONS: Record<string, string> = {
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  map: '<path d="M12 21s-6-5.7-6-11a6 6 0 0 1 12 0c0 5.3-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  cart: '<path d="M3 4h2l2.4 11h10.2L20 8H7"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
  leaf: '<path d="M5 19c0-8 5-14 15-14 0 10-6 15-14 15"/><path d="M5 19c3-5 6-8 10-10"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/>',
  users: '<circle cx="9" cy="9" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="10" r="2.5"/><path d="M16 14.5A5 5 0 0 1 21 20"/>',
  spark: '<path d="M12 3v5M12 16v5M3 12h5M16 12h5M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3"/>',
};
const icon = (name: string) =>
  `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ICONS.star}</svg>`;

/**
 * The contact email as a working link, without the address ever appearing as plain text in the
 * page source: the visible text is built by CSS from two separate attributes, and the link target
 * is written as numeric entities. This deters the simple harvesters that search page source for
 * `name@domain`; a determined one can still read it, and a contact form is the stronger fix.
 */
function contactLink(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '';
  const user = email.slice(0, at);
  const host = email.slice(at + 1);
  return `<a class="mail" href="${entities(`mailto:${email}`)}" data-u="${esc(user)}" data-d="${esc(host)}" aria-label="Send us an email"></a>`;
}

export function renderStarterPageHtml(
  c: StarterPageContent,
  domainName: string,
  opts: { reportUrl?: string; year?: number } = {},
): string {
  const accent = /^#[0-9a-fA-F]{6}$/.test(c.accentColor) ? c.accentColor : DEFAULT_ACCENT;
  const cta = c.ctaUrl && isSafeStarterLink(c.ctaUrl) ? c.ctaUrl : null;
  const external = cta !== null && cta !== '#contact' && !cta.startsWith('mailto:');
  const ctaHref = cta?.startsWith('mailto:') ? entities(cta) : cta ? esc(cta) : null;
  const year = opts.year ?? new Date().getFullYear();
  const reportUrl = opts.reportUrl && /^https?:\/\//i.test(opts.reportUrl) ? esc(opts.reportUrl) : null;
  const title = `${c.siteTitle}${c.headline && c.headline !== c.siteTitle ? ` | ${c.headline}` : ''}`;
  const summary = (c.tagline || c.description).slice(0, 160);

  const sections = c.sections
    .map(
      (s) => `<article class="card">${icon(s.icon)}<h3>${esc(s.title)}</h3><p>${esc(s.body)}</p></article>`,
    )
    .join('');

  const contact = c.contactEmail
    ? `<p>Email us at ${contactLink(c.contactEmail)}</p>`
    : '<p class="muted">Contact details will be added soon.</p>';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(summary)}">
<style>
:root{--a:${accent};--bg:#ffffff;--fg:#171717;--mut:#525252;--card:#f6f7f6;--line:#e5e5e5}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--fg:#f5f5f5;--mut:#b3b3b3;--card:#1c1c1c;--line:#2e2e2e}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.wrap{max-width:960px;margin:0 auto;padding:0 24px}
header{border-bottom:1px solid var(--line)}
header .wrap{display:flex;align-items:center;min-height:64px;font-weight:700;font-size:18px}
.hero{padding:72px 0 56px}
.hero h1{font-size:clamp(30px,6vw,52px);line-height:1.1;margin:0 0 16px;letter-spacing:-.02em}
.hero p.tag{font-size:20px;color:var(--mut);margin:0 0 28px;max-width:640px}
.btn{display:inline-block;background:var(--a);color:#fff;text-decoration:none;font-weight:600;padding:13px 24px;border-radius:8px}
.btn:focus-visible,.mail:focus-visible{outline:3px solid var(--a);outline-offset:3px}
.about{padding:8px 0 40px;max-width:720px;color:var(--mut);font-size:18px}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));padding-bottom:56px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:22px}
.card h3{margin:12px 0 6px;font-size:18px}.card p{margin:0;color:var(--mut)}
.ic{width:28px;height:28px;color:var(--a)}
#contact{border-top:1px solid var(--line);padding:40px 0}
#contact h2{margin:0 0 8px}.muted{color:var(--mut)}
.mail{color:var(--a);font-weight:600}
.mail::before{content:attr(data-u) "\\40" attr(data-d)}
footer{border-top:1px solid var(--line);padding:24px 0;color:var(--mut);font-size:14px}
footer a{color:inherit}
</style>
</head>
<body>
<header><div class="wrap">${esc(c.siteTitle)}</div></header>
<main>
<section class="hero"><div class="wrap">
<h1>${esc(c.headline)}</h1>
${c.tagline ? `<p class="tag">${esc(c.tagline)}</p>` : ''}
${ctaHref ? `<a class="btn" href="${ctaHref}"${external ? ' rel="noopener noreferrer nofollow"' : ''}>${esc(c.ctaLabel)}</a>` : ''}
</div></section>
${c.description ? `<section class="wrap about"><p>${esc(c.description)}</p></section>` : ''}
${sections ? `<section class="wrap grid">${sections}</section>` : ''}
<section id="contact"><div class="wrap"><h2>Get in touch</h2>${contact}</div></section>
</main>
<footer><div class="wrap">&copy; ${year} ${esc(c.siteTitle)} &middot; ${esc(domainName)} &middot; Built with Zoiko Domains${reportUrl ? ` &middot; <a href="${reportUrl}" rel="noopener noreferrer">Report this website</a>` : ''}</div></footer>
</body>
</html>`;
}
