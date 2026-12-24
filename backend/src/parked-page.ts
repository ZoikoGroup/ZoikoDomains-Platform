import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// The page a visitor sees on a domain that is registered with us but has no website yet.
// Public pages run under a strict policy (no scripts), so the page is plain HTML and CSS: the icons and the stripe
// artwork are inline, and the font and logo are served from our own address (see parkedAsset below).

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const ASSET_DIR = fileURLToPath(new URL('../assets/parked/', import.meta.url));
const ASSETS: Record<string, { file: string; type: string }> = {
  'manrope.woff2': { file: 'manrope-latin.woff2', type: 'font/woff2' },
  'logo.png': { file: 'zoiko-domains-logo.png', type: 'image/png' },
};
const assetCache = new Map<string, Buffer>();

/** A file the parked page uses. Only the names above are ever read. */
export async function parkedAsset(name: string): Promise<{ body: Buffer; type: string } | null> {
  const a = Object.prototype.hasOwnProperty.call(ASSETS, name) ? ASSETS[name] : undefined;
  if (!a) return null;
  const hit = assetCache.get(a.file);
  if (hit) return { body: hit, type: a.type };
  try {
    const body = await readFile(ASSET_DIR + a.file);
    assetCache.set(a.file, body);
    return { body, type: a.type };
  } catch {
    return null;
  }
}

/** Where the search form may send a visitor: the app's own address, or nowhere if it cannot be read. */
export function parkedFormAction(appUrl: string): string {
  try {
    return new URL(appUrl).origin;
  } catch {
    return "'none'";
  }
}

const ICON = {
  arrowUpRight: (stroke: string) =>
    `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M5.25 12.75L12.75 5.25M12.75 12V5.25H6" stroke="${stroke}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  website: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3.75 3.33333H16.25C16.9404 3.33333 17.5 3.89298 17.5 4.58333V15.4167C17.5 16.107 16.9404 16.6667 16.25 16.6667H3.75C3.05964 16.6667 2.5 16.107 2.5 15.4167V4.58333C2.5 3.89298 3.05964 3.33333 3.75 3.33333Z" stroke="#232620" stroke-width="1.58333" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.5 7.5H17.5" stroke="#232620" stroke-width="1.58333" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  mail: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3.75 4.16667H16.25C16.9404 4.16667 17.5 4.72631 17.5 5.41667V14.5833C17.5 15.2737 16.9404 15.8333 16.25 15.8333H3.75C3.05964 15.8333 2.5 15.2737 2.5 14.5833V5.41667C2.5 4.72631 3.05964 4.16667 3.75 4.16667Z" stroke="#232620" stroke-width="1.58333" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.91667 5.41667L10 10.8333L17.0833 5.41667" stroke="#232620" stroke-width="1.58333" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  forward: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M12.5 4.16667L16.6667 8.33333L12.5 12.5" stroke="#232620" stroke-width="1.58333" stroke-linecap="round" stroke-linejoin="round"/><path d="M16.6667 8.33333H9.16667C7.84058 8.33333 6.56882 8.86012 5.63113 9.7978C4.69345 10.7355 4.16667 12.0073 4.16667 13.3333V15.8333" stroke="#232620" stroke-width="1.58333" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  arrowRight: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4.16667 10H15.8333M10.8333 15L15.8333 10L10.8333 5" stroke="#232620" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const STRIPES = `<svg class="stripes" width="832" height="156" viewBox="0 0 832 156" fill="none" aria-hidden="true" focusable="false"><g clip-path="url(#zp-clip)"><g stroke="#5A5F52" stroke-width="2.38634"><path d="M-0.231445 157.915L89.2565 -1.55806"/><path d="M423.344 157.915L512.832 -1.55805"/><path d="M536.694 157.915L626.182 -1.55806"/><path d="M650.046 157.915L739.534 -1.55805"/><path d="M763.396 157.915L852.884 -1.55806"/><path d="M876.748 157.915L966.236 -1.55805"/></g><g fill="#D8EC36"><path d="M178 8.13555H134V49.668H178V8.13555Z"/><path d="M178 90.1875H134V131.72H178V90.1875Z"/><path d="M220.505 157.915L312.976 -1.55806H360.703L268.232 157.915H220.505Z"/><path d="M333.856 157.915L426.327 -1.55806H474.054L381.583 157.915H333.856Z"/></g></g><defs><clipPath id="zp-clip"><rect width="832" height="156" fill="white"/></clipPath></defs></svg>`;

const CSS = `
@font-face{font-family:Manrope;font-style:normal;font-weight:400 800;font-display:swap;src:url(/_zoiko/parked/manrope.woff2) format('woff2')}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;background:#fff;color:#232620;
  font-family:Manrope,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:16px;line-height:1.5}
main{flex:1;display:flex;flex-direction:column}
a{color:inherit;text-decoration:none}
a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid #232620;outline-offset:2px}
.top{display:flex;align-items:center;justify-content:space-between;gap:16px;height:84px;padding:0 100px;border-bottom:1px solid #e3e5dd}
.top img{display:block;width:221.88px;height:26px;max-width:100%}
.top .visit{display:flex;align-items:center;gap:10px;min-height:44px;font-size:15px;font-weight:600}
.hero{position:relative;overflow:hidden;background:#232620;color:#fff;min-height:430px;padding:60px 100px 46px}
.tag{display:flex;align-items:center;gap:12px;color:#d8ec36;font-size:16px;font-weight:600}
.tag i{display:block;width:9px;height:9px;background:#d8ec36}
h1{margin:20px 0 0;padding-top:6px;font-size:clamp(40px,8.2vw,100px);font-weight:600;letter-spacing:-.05em;line-height:1.1376;overflow-wrap:anywhere}
.lead{position:relative;margin-top:40px;max-width:640px;font-size:20px;line-height:1.4}
.lead p{margin:0}
.lead .a{font-weight:500}
.lead .b{margin-top:10.5px;color:#b9beb0}
.stripes{position:absolute;right:0;bottom:0;display:block;width:832px;max-width:60%;height:auto}
.grid{flex:1;display:grid;grid-template-columns:minmax(0,1.33fr) minmax(0,1fr)}
.owner{background:#d8ec36;padding:46px 56px 70px 100px}
.visitor{background:#eef0e8;padding:46px 100px 40px 44px}
.label{font-size:14px;font-weight:700}
h2{margin:9px 0 0;font-weight:700;letter-spacing:-.035em}
.owner h2{font-size:42px;line-height:1.08}
.owner p{margin:0;padding-top:12px;color:#2f332b}
.actions{display:flex;flex-wrap:wrap;align-items:center;gap:20px;padding-top:21px}
.btn{display:inline-flex;align-items:center;justify-content:space-between;gap:27px;min-height:56px;padding:0 22px;border-radius:4px;background:#232620;color:#fff;font-size:16.5px;font-weight:700}
.note{max-width:260px;margin:0;padding:0;font-size:13.5px;font-weight:500;color:#232620}
.next{display:flex;gap:18px;margin:0;padding:21px 0 0;list-style:none}
.next li{flex:1 0 0;min-width:0}
.next a{display:flex;align-items:center;gap:12px;min-height:48px;padding:17px 0 5px;border-top:2px solid #232620;font-size:15.5px;font-weight:600}
.visitor h2{margin-top:6px;font-size:32px;font-weight:600;line-height:34.547px}
.visitor .sub{margin:0;padding:12px 0 15px;color:#4c5246}
.search{display:flex;margin-top:20px;overflow:hidden;border:1px solid #232620;border-radius:4px;background:#fff}
.search input{flex:1 1 0;min-width:0;height:50px;padding:0 16px;border:0;background:transparent;color:#232620;font:inherit;font-size:16px}
.search input::placeholder{color:#757575;opacity:1}
.search input:focus-visible{outline-offset:-3px}
.search button{min-width:110px;padding:0 27.67px;border:0;background:#232620;color:#fff;font:inherit;font-size:16px;font-weight:700;cursor:pointer}
.contact{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:56px;margin-top:26px;padding:16px 0;border-top:1px solid #c9cdc0}
.foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:20px;padding:24px 100px;border-top:1px solid #e3e5dd;background:#fff}
.brand{display:flex;align-items:center;gap:14px}
.mark{display:flex;align-items:center;justify-content:center;flex:none;width:38px;height:38px;border-radius:6px;background:#232620;color:#d8ec36;font-size:16px;font-weight:800;letter-spacing:-.06em}
.brand b{display:block;font-size:13.5px;line-height:19.58px}
.brand span{display:block;color:#4c5246;font-size:13.5px;line-height:19.58px}
.foot nav{display:flex;flex-wrap:wrap;gap:0 28px}
.foot nav a{display:flex;align-items:center;min-height:44px;font-size:14.5px;font-weight:500}
@media (max-width:1100px){.top,.hero,.foot{padding-left:48px;padding-right:48px}.owner{padding-left:48px}.visitor{padding-right:48px}}
@media (max-width:900px){.grid{grid-template-columns:1fr}.owner{padding:40px 28px 48px}.visitor{padding:40px 28px 44px}.stripes{display:none}.hero{min-height:0}}
@media (max-width:640px){.top,.hero,.foot{padding-left:20px;padding-right:20px}.top{height:72px}.top img{width:180px;height:auto}.hero{padding-top:40px}
  .owner h2{font-size:34px}.next{flex-direction:column;gap:0}.lead{font-size:18px}.btn{width:100%}.foot nav{gap:0 20px}}
`;

export function parkedPageHtml(domainName: string, appUrl: string): string {
  const d = esc(domainName);
  const base = appUrl.replace(/\/$/, '');
  const b = esc(base);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${d} - registered with Zoiko Domains</title>
<style>${CSS}</style>
</head>
<body>
<header class="top">
  <a href="${b}" aria-label="Zoiko Domains"><img src="/_zoiko/parked/logo.png" width="222" height="26" alt="Zoiko Domains"></a>
  <a class="visit" href="${b}">Visit Zoiko Domains ${ICON.arrowUpRight('#232620')}</a>
</header>
<main>
  <section class="hero">
    <div class="tag"><i></i><span>Parked domain</span></div>
    <h1>${d}</h1>
    <div class="lead">
      <p class="a">This domain is registered<br>through Zoiko Domains.</p>
      <p class="b">A website has not been connected yet.</p>
    </div>
    ${STRIPES}
  </section>
  <div class="grid">
    <section class="owner">
      <div class="label">Domain owner</div>
      <h2>Put your domain to work.</h2>
      <p>Sign in to manage your domain and choose your next step.</p>
      <div class="actions">
        <a class="btn" href="${b}/domains">Manage my domain ${ICON.arrowUpRight('#D8EC36')}</a>
        <p class="note">Continues to your Zoiko Domains account. This page never asks for your password.</p>
      </div>
      <ul class="next" aria-label="What you can set up after signing in">
        <li><a href="${b}/builder">${ICON.website}Website</a></li>
        <li><a href="${b}/email">${ICON.mail}Business email</a></li>
        <li><a href="${b}/domains">${ICON.forward}Forwarding</a></li>
      </ul>
    </section>
    <section class="visitor">
      <div class="label">Visitor</div>
      <h2>Find your own<br>perfect domain.</h2>
      <p class="sub">Search for a different name that&rsquo;s available.</p>
      <form class="search" action="${b}/domains/search" method="get" role="search">
        <input type="text" name="q" placeholder="yourname.com" aria-label="Domain name to search for" autocomplete="off" maxlength="63">
        <button type="submit">Search</button>
      </form>
      <a class="contact" href="${b}/contact?domain=${encodeURIComponent(domainName)}"><span>Contact the owner of this domain</span>${ICON.arrowRight}</a>
    </section>
  </div>
</main>
<footer class="foot">
  <div class="brand">
    <div class="mark" aria-hidden="true">://</div>
    <div><b>Domain parking by Zoiko Domains</b><span>Registrar placeholder, not the domain owner&rsquo;s website</span></div>
  </div>
  <nav aria-label="Zoiko Domains">
    <a href="${b}/support">Help</a>
    <a href="${b}/privacy">Privacy</a>
    <a href="${b}/abuse">Report abuse</a>
  </nav>
</footer>
</body>
</html>`;
}
