import { STARTER_HERO_LABELS, STARTER_HERO_VARIANTS, defaultStarterLayout, type StarterHeroVariant, type StarterPageContent } from '@zoiko/shared';

export { STARTER_HERO_LABELS, STARTER_HERO_VARIANTS };

/** The page's layout, or the usual one for its type for a page that has none yet. */
export const layoutOf = (draft: StarterPageContent) => draft.layout ?? defaultStarterLayout(draft.category);

export const setHero = (draft: StarterPageContent, hero: StarterHeroVariant): StarterPageContent => ({
  ...draft,
  layout: { ...layoutOf(draft), hero },
});

export const removeLayout = (draft: StarterPageContent): StarterPageContent => {
  const { layout: _drop, ...rest } = draft;
  void _drop;
  return rest;
};

/** How the hero looks in the editor canvas. Mirrors the published page (see the renderer's hero styles). */
export const HERO_VARIANT_CSS = `
.zf-hv-centered .zf-hv-inner{text-align:center}
.zf-hv-centered .zf-hv-inner h1,.zf-hv-centered .zf-hv-inner p{margin-left:auto;margin-right:auto}
.zf-hv-minimal{padding-top:32px!important;padding-bottom:20px!important}
.zf-hv-split .zf-hv-inner{display:grid;grid-template-columns:1.1fr .9fr;column-gap:40px;align-items:center}
.zf-hv-split .zf-hv-inner>*{grid-column:1}
.zf-hv-split .zf-hv-inner>.zf-hv-art,.zf-hv-split .zf-hv-inner>div.mt-7{grid-column:2;grid-row:1 / span 3;margin-top:0}
.zf-hv-m.zf-hv-split .zf-hv-inner{display:block}
.zf-hv-art{min-height:240px;border-radius:21px;background:radial-gradient(circle at 85% 15%,rgba(255,255,255,.1),transparent 55%),var(--hv-a);display:flex;align-items:center;justify-content:center;font-size:110px;font-weight:800;color:var(--hv-on)}
.zf-hv-m .zf-hv-art{min-height:150px;font-size:72px;margin-top:20px}
.zf-hv-image{color:var(--hv-on);padding-top:80px!important;padding-bottom:70px!important}
.zf-hv-photo{color:#fff}
.zf-hv-image h1,.zf-hv-image p{color:inherit!important}
.zf-hv-image button[title^="Click to edit Button"]{background:var(--hv-on)!important;color:var(--hv-a)!important}
`;
