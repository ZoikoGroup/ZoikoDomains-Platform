import {
  STARTER_CARD_LABELS, STARTER_CARD_STYLES, STARTER_DENSITIES, STARTER_DENSITY_LABELS, STARTER_HEADING_LABELS, STARTER_HEADING_STYLES,
  STARTER_HERO_LABELS, STARTER_HERO_VARIANTS, defaultStarterLayout,
  type StarterCardStyle, type StarterDensity, type StarterHeadingStyle, type StarterHeroVariant, type StarterPageContent,
} from '@zoiko/shared';

export {
  STARTER_CARD_LABELS, STARTER_CARD_STYLES, STARTER_DENSITIES, STARTER_DENSITY_LABELS, STARTER_HEADING_LABELS, STARTER_HEADING_STYLES,
  STARTER_HERO_LABELS, STARTER_HERO_VARIANTS,
};

/** The page's layout, or the usual one for its type for a page that has none yet. */
export const layoutOf = (draft: StarterPageContent) => draft.layout ?? defaultStarterLayout(draft.category);

export const setHero = (draft: StarterPageContent, hero: StarterHeroVariant): StarterPageContent => ({
  ...draft,
  layout: { ...layoutOf(draft), hero },
});

export const setCards = (draft: StarterPageContent, cards: StarterCardStyle): StarterPageContent => ({ ...draft, layout: { ...layoutOf(draft), cards } });
export const setHeadings = (draft: StarterPageContent, headings: StarterHeadingStyle): StarterPageContent => ({ ...draft, layout: { ...layoutOf(draft), headings } });
export const setDensity = (draft: StarterPageContent, density: StarterDensity): StarterPageContent => ({ ...draft, layout: { ...layoutOf(draft), density } });

export const removeLayout = (draft: StarterPageContent): StarterPageContent => {
  const { layout: _drop, ...rest } = draft;
  void _drop;
  return rest;
};

/** How the hero looks in the editor canvas. Mirrors the published page (see the renderer's hero styles). */
export const HERO_VARIANT_CSS = `
.zf-hv{position:relative;overflow:hidden;isolation:isolate}
.zf-hv>.zf-hv-inner{position:relative;z-index:1}
.zf-hv::before,.zf-hv::after{content:"";position:absolute;z-index:0;border-radius:50%;pointer-events:none;filter:blur(8px)}
.zf-hv::before{width:460px;height:460px;top:-160px;right:-100px;background:radial-gradient(circle,color-mix(in srgb,var(--hv-a) 26%,transparent),transparent 68%);animation:zf-drift 14s ease-in-out infinite alternate}
.zf-hv::after{width:380px;height:380px;bottom:-170px;left:-90px;background:radial-gradient(circle,color-mix(in srgb,var(--hv-a) 20%,transparent),transparent 68%);animation:zf-drift 18s ease-in-out -6s infinite alternate-reverse}
@keyframes zf-drift{from{transform:translate(0,0) scale(1)}to{transform:translate(-36px,28px) scale(1.12)}}
@media (prefers-reduced-motion:reduce){.zf-hv::before,.zf-hv::after{animation:none}}
.zf-hv-centered .zf-hv-inner{text-align:center}
.zf-hv-centered .zf-hv-inner h1,.zf-hv-centered .zf-hv-inner p{margin-left:auto;margin-right:auto}
.zf-hv-centered[style*="text-align: left"] .zf-hv-inner,.zf-hv-centered[style*="text-align:left"] .zf-hv-inner{text-align:left}
.zf-hv-centered[style*="text-align: left"] .zf-hv-inner h1,.zf-hv-centered[style*="text-align:left"] .zf-hv-inner h1,.zf-hv-centered[style*="text-align: left"] .zf-hv-inner p,.zf-hv-centered[style*="text-align:left"] .zf-hv-inner p{margin-left:0;margin-right:auto}
.zf-hv-centered[style*="text-align: right"] .zf-hv-inner,.zf-hv-centered[style*="text-align:right"] .zf-hv-inner{text-align:right}
.zf-hv-centered[style*="text-align: right"] .zf-hv-inner h1,.zf-hv-centered[style*="text-align:right"] .zf-hv-inner h1,.zf-hv-centered[style*="text-align: right"] .zf-hv-inner p,.zf-hv-centered[style*="text-align:right"] .zf-hv-inner p{margin-left:auto;margin-right:0}
.zf-hv-minimal{padding-top:32px!important;padding-bottom:20px!important}
.zf-hv-split .zf-hv-inner{display:grid;grid-template-columns:1.1fr .9fr;column-gap:40px;align-items:center}
.zf-hv-split .zf-hv-inner>*{grid-column:1}
.zf-hv-split .zf-hv-inner>.zf-hv-art,.zf-hv-split .zf-hv-inner>div.mt-7{grid-column:2;grid-row:1 / span 3;margin-top:0}
.zf-hv-split-left .zf-hv-inner{display:grid;grid-template-columns:.9fr 1.1fr;column-gap:40px;align-items:center}
.zf-hv-split-left .zf-hv-inner>*{grid-column:2}
.zf-hv-split-left .zf-hv-inner>.zf-hv-art,.zf-hv-split-left .zf-hv-inner>div.mt-7{grid-column:1;grid-row:1 / span 3;margin-top:0}
.zf-hv-m.zf-hv-split .zf-hv-inner,.zf-hv-m.zf-hv-split-left .zf-hv-inner{display:block}
.zf-hv-art{min-height:240px;border-radius:21px;background:radial-gradient(circle at 85% 15%,rgba(255,255,255,.1),transparent 55%),var(--hv-a);display:flex;align-items:center;justify-content:center;font-size:110px;font-weight:800;color:var(--hv-on)}
.zf-hv-m .zf-hv-art{min-height:150px;font-size:72px;margin-top:20px}
.zf-hv-image{color:var(--hv-on);padding-top:80px!important;padding-bottom:70px!important}
.zf-hv-photo{color:#fff}
.zf-hv-image h1,.zf-hv-image p{color:inherit!important}
.zf-hv-image button[title^="Click to edit Button"]:not([data-cbg]){background:var(--hv-on)!important}
.zf-hv-image button[title^="Click to edit Button"]:not([data-cfg]){color:var(--hv-a)!important}
`;
