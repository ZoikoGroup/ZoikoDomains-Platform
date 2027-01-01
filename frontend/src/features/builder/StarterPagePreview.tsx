'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import {
  isSafeStarterLink,
  parseColoredText,
  joinColoredParts,
  type ColoredPart,
  isSafeStarterMediaDataUrl,
  STARTER_LOOPING_ANIMATIONS,
  parseSocialLinks,
  STARTER_SOCIAL_EXTRA_ICONS,
  parseStarterPills,
  parseStarterReviews,
  parseStarterStats,
  readableOn,
  resolveStarterDesign,
  starterChromeModel,
  starterHasContactPage,
  STARTER_CONTACT_BUTTON,
  STARTER_CONTACT_SUMMARY,
  starterHeadedSections,
  starterSectionAnchor,
  starterDarkFooterColours,
  type StarterBlockStyle,
  type StarterPageContent,
  type StarterPageSection,
  type StarterSocialPlatform,
  layoutVariantCss,
} from '@zoiko/shared';
import { ContactFormPreview } from './ContactFormPreview';
import { canvasAccent, canvasDesignCss } from './design';
import { DARK_FOOTER_CSS } from './chrome';
import { HERO_VARIANT_CSS } from './layout';

const SOCIAL_SVG_NODES: Record<StarterSocialPlatform, React.ReactNode> = {
  ...(Object.fromEntries(
    Object.entries(STARTER_SOCIAL_EXTRA_ICONS).map(([k, v]) => [k, <g key={k} dangerouslySetInnerHTML={{ __html: v }} />]),
  ) as Record<keyof typeof STARTER_SOCIAL_EXTRA_ICONS, React.ReactNode>),
  instagram: (
    <>
      <rect x="2" y="2" width="20" height="20" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1" />
    </>
  ),
  email: (
    <>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-10 7L2 7" />
    </>
  ),
  facebook: <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />,
  linkedin: (
    <>
      <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z" />
      <rect x="2" y="9" width="4" height="12" />
      <circle cx="4" cy="4" r="2" />
    </>
  ),
  x: <path d="M4 4l16 16M20 4L4 20" />,
  youtube: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="4" />
      <polygon points="10,9 16,12 10,15" fill="currentColor" stroke="none" />
    </>
  ),
  whatsapp: <path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 20l1-5.2A8.5 8.5 0 1 1 21 11.5z" />,
  github: (
    <path d="M9 19c-4.5 1.5-4.5-2.5-6-3m12 6v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V22" />
  ),
};

const FONT_STACKS: Record<string, string> = {
  lucida: '"Lucida Sans","Lucida Grande","Lucida Sans Unicode",Verdana,sans-serif',
  sans: 'system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
  inter: '"Inter","Segoe UI",Roboto,Helvetica,Arial,sans-serif',
  poppins: '"Poppins","Segoe UI",Roboto,sans-serif',
  montserrat: '"Montserrat","Segoe UI",Arial,sans-serif',
  lato: '"Lato","Segoe UI",Arial,sans-serif',
  opensans: '"Open Sans","Segoe UI",Arial,sans-serif',
  raleway: '"Raleway","Segoe UI",sans-serif',
  geometric: '"Century Gothic","Avenir Next","Futura",sans-serif',
  humanist: '"Gill Sans","Optima","Segoe UI",sans-serif',
  calibri: 'Calibri,Carlito,"Segoe UI",Lato,sans-serif',
  arial: 'Arial,"Helvetica Neue",Helvetica,sans-serif',
  verdana: 'Verdana,Geneva,"Segoe UI",sans-serif',
  tahoma: 'Tahoma,"Segoe UI",Geneva,sans-serif',
  grotesk: '"Helvetica Neue",Arial,sans-serif',
  rounded: '"Trebuchet MS","Segoe UI",system-ui,sans-serif',
  serif: 'Georgia,Cambria,"Times New Roman",Times,serif',
  playfair: '"Playfair Display",Georgia,"Times New Roman",serif',
  merriweather: '"Merriweather",Georgia,serif',
  lora: '"Lora",Georgia,serif',
  editorial: '"Palatino Linotype","Book Antiqua",Palatino,Georgia,serif',
  times: '"Times New Roman",Times,serif',
  baskerville: '"Baskerville","Garamond",Georgia,serif',
  slab: '"Rockwell","Courier New",serif',
  mono: 'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace',
  firacode: '"Fira Code",Consolas,monospace',
  typewriter: '"Courier New",Courier,monospace',
  display: '"Impact","Arial Black",sans-serif',
  casual: '"Comic Sans MS","Segoe Print",cursive,sans-serif',
};

const PREVIEW_KEYFRAMES =
  '@keyframes sb-fade{from{opacity:0}to{opacity:1}}' +
  '@keyframes sb-slide-up{from{opacity:0;transform:translateY(28px)}to{opacity:1;transform:none}}' +
  '@keyframes sb-slide-left{from{opacity:0;transform:translateX(-36px)}to{opacity:1;transform:none}}' +
  '@keyframes sb-slide-right{from{opacity:0;transform:translateX(36px)}to{opacity:1;transform:none}}' +
  '@keyframes sb-zoom{from{opacity:0;transform:scale(.92)}to{opacity:1;transform:none}}' +
  '@keyframes sb-slide-down{from{opacity:0;transform:translateY(-28px)}to{opacity:1;transform:none}}' +
  '@keyframes sb-zoom-out{from{opacity:0;transform:scale(1.12)}to{opacity:1;transform:none}}' +
  '@keyframes sb-flip{from{opacity:0;transform:perspective(600px) rotateX(-60deg)}to{opacity:1;transform:none}}' +
  '@keyframes sb-rotate{from{opacity:0;transform:rotate(-8deg) scale(.95)}to{opacity:1;transform:none}}' +
  '@keyframes sb-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.05)}}' +
  '@keyframes sb-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}' +
  '@keyframes sb-bounce{0%,100%{transform:translateY(0)}40%{transform:translateY(-14px)}60%{transform:translateY(-6px)}}' +
  '@keyframes sb-fade-pulse{0%,100%{opacity:1}50%{opacity:.35}}' +
  '@media (prefers-reduced-motion:reduce){[style*="sb-"]{animation:none!important}}';

function toReactStyle(st?: StarterBlockStyle, extra?: React.CSSProperties): React.CSSProperties | undefined {
  if (!st && !extra) return undefined;
  const out: React.CSSProperties = { ...extra };
  if (st?.fontSizePx) out.fontSize = `${st.fontSizePx}px`;
  if (st?.fontFamily && FONT_STACKS[st.fontFamily]) out.fontFamily = FONT_STACKS[st.fontFamily];
  if (st?.bold === true) out.fontWeight = 700;
  if (st?.bold === false) out.fontWeight = 400;
  if (st?.italic) out.fontStyle = 'italic';
  if (st?.underline) out.textDecoration = 'underline';
  if (st?.align) out.textAlign = st.align;
  if (typeof st?.paddingPx === 'number') out.padding = `${st.paddingPx}px`;
  if (typeof st?.paddingTopPx === 'number') out.paddingTop = `${st.paddingTopPx}px`;
  if (typeof st?.paddingRightPx === 'number') out.paddingRight = `${st.paddingRightPx}px`;
  if (typeof st?.paddingBottomPx === 'number') out.paddingBottom = `${st.paddingBottomPx}px`;
  if (typeof st?.paddingLeftPx === 'number') out.paddingLeft = `${st.paddingLeftPx}px`;
  if (typeof st?.marginTopPx === 'number') out.marginTop = `${st.marginTopPx}px`;
  if (typeof st?.marginRightPx === 'number') out.marginRight = `${st.marginRightPx}px`;
  if (typeof st?.marginBottomPx === 'number') out.marginBottom = `${st.marginBottomPx}px`;
  if (typeof st?.marginLeftPx === 'number') out.marginLeft = `${st.marginLeftPx}px`;
  if (st?.color) out.color = st.color;
  if (st?.bgColor) {
    if (st.bgColor.trim().toLowerCase().startsWith('linear-gradient(')) out.backgroundImage = st.bgColor;
    else out.backgroundColor = st.bgColor;
  }
  if (st?.bgImageDataUrl && isSafeStarterMediaDataUrl(st.bgImageDataUrl)) {
    out.backgroundImage = `url("${st.bgImageDataUrl}")`;
    out.backgroundSize = 'cover';
    out.backgroundPosition = 'center';
  }
  if (st?.animation && st.animation !== 'none') {
    out.animation = STARTER_LOOPING_ANIMATIONS.includes(st.animation) ? `sb-${st.animation} 2.6s ease-in-out infinite` : `sb-${st.animation} .8s ease both`;
  }
  if (typeof st?.borderRadiusPx === 'number') out.borderRadius = `${st.borderRadiusPx}px`;
  if (typeof st?.boxWidthPx === 'number') {
    out.width = `${st.boxWidthPx}px`;
    out.maxWidth = '100%';
    out.flex = '0 0 auto';
    out.justifySelf = st.align === 'center' ? 'center' : st.align === 'right' ? 'end' : 'start';
    if (st.marginLeftPx === undefined && st.marginRightPx === undefined) {
      if (st.align === 'center') {
        out.marginLeft = 'auto';
        out.marginRight = 'auto';
      } else if (st.align === 'right') {
        out.marginLeft = 'auto';
        out.marginRight = '0';
      }
    }
    if (st.boxWidthPx > 460) out.gridColumn = '1 / -1';
  }
  if (typeof st?.boxHeightPx === 'number') {
    out.height = `${st.boxHeightPx}px`;
    out.alignSelf = 'start';
    out.overflow = 'auto';
  }
  return out;
}

function toImageReactStyle(st?: StarterBlockStyle): React.CSSProperties | undefined {
  if (!st) return undefined;
  const out: React.CSSProperties = {};
  if (typeof st.imageWidthPx === 'number') {
    out.width = `${st.imageWidthPx}px`;
    out.maxWidth = '100%';
  } else if (typeof st.imageWidthPct === 'number') {
    out.width = `${st.imageWidthPct}%`;
  }
  if (typeof st.imageHeightPx === 'number') {
    out.height = `${st.imageHeightPx}px`;
    out.maxHeight = `${st.imageHeightPx}px`;
  }
  if (st.imageFit) out.objectFit = st.imageFit;
  if (typeof st.borderRadiusPx === 'number') out.borderRadius = `${st.borderRadiusPx}px`;
  if (st.shadow) out.boxShadow = '0 14px 30px rgba(0,0,0,0.14)';
  if (st.align === 'center') {
    out.marginLeft = 'auto';
    out.marginRight = 'auto';
  } else if (st.align === 'right') {
    out.marginLeft = 'auto';
    out.marginRight = 0;
  }
  return out;
}

export type OuterSectionKind = 'headerSection' | 'heroSection' | 'descriptionSection' | 'gridSection' | 'contactSection' | 'footerSection';

export type BuilderEditTarget =
  | { kind: 'siteTitle' }
  | { kind: 'headline' }
  | { kind: 'tagline' }
  | { kind: 'cta' }
  | { kind: 'media' }
  | { kind: 'description' }
  | { kind: 'card'; index: number; childPath?: number[]; subTarget?: 'block' | 'icon' | 'title' | 'body' | 'button' }
  | { kind: 'contact'; subTarget?: 'title' | 'body' }
  | { kind: 'headerSection' }
  | { kind: 'heroSection' }
  | { kind: 'descriptionSection' }
  | { kind: 'gridSection'; part?: number }
  | { kind: 'contactSection' }
  | { kind: 'footerSection'; part?: 'brand' | 'explore' | 'contact' | 'follow' | 'location' | 'copyright' };

const ICON_PATHS: Record<string, string> = {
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
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  briefcase: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>',
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  compass: '<circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/>',
  laptop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/>',
  graduation: '<path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  trending: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><polygon points="23 7 16 12 23 17 23 7"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  mic: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="19" x2="12" y2="22"/>',
  coffee: '<path d="M17 8h1a4 4 0 0 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/>',
  home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.5"/>',
  gift: '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
  bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  smartphone: '<rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>',
  truck: '<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  umbrella: '<path d="M23 12a11.05 11.05 0 0 0-22 0zm-5 7a3 3 0 0 1-6 0v-7"/>',
  wallet: '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  anchor: '<circle cx="12" cy="5" r="3"/><line x1="12" y1="22" x2="12" y2="8"/><path d="M5 12H2a10 10 0 0 0 20 0h-3"/>',
  aperture: '<circle cx="12" cy="12" r="10"/><line x1="14.31" y1="8" x2="20.05" y2="17.94"/><line x1="9.69" y1="8" x2="21.17" y2="8"/><line x1="7.38" y1="12" x2="13.12" y2="2.06"/><line x1="9.69" y1="16" x2="3.95" y2="6.06"/><line x1="14.31" y1="16" x2="2.83" y2="16"/><line x1="16.62" y1="12" x2="10.88" y2="21.94"/>',
  archive: '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>',
  battery: '<rect x="1" y="6" width="18" height="12" rx="2"/><line x1="23" y1="13" x2="23" y2="11"/>',
  box: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  car: '<path d="M14 16H9m10 0h3v-3.15a1 1 0 0 0-.84-.99L16 11l-2.7-3.6a1 1 0 0 0-.8-.4H5.24a2 2 0 0 0-1.8 1.1l-.8 1.63A6 6 0 0 0 2 12.42V16h2"/><circle cx="6.5" cy="16.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
  clipboard: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>',
  cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/>',
  creditCard: '<rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/>',
  crown: '<path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>',
  dollar: '<line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  droplet: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  feather: '<path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/>',
  film: '<rect x="2" y="2" width="20" height="20" rx="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  gem: '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
  headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/>',
  hourglass: '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  mapPin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  medal: '<path d="M7.21 15 2.66 7.14a2 2 0 0 1 .13-2.2L4.4 2.8A2 2 0 0 1 6 2h12a2 2 0 0 1 1.6.8l1.6 2.14a2 2 0 0 1 .14 2.2L16.79 15"/><path d="M11 12 5.12 2.2"/><path d="m13 12 5.88-9.8"/><path d="M8 7h8"/><circle cx="12" cy="17" r="5"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
  navigation: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  package: '<line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  percent: '<line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  pieChart: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  printer: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  radio: '<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/>',
  rss: '<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/>',
  send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  server: '<rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/>',
  shoppingBag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>',
};

let EDIT_VER = 0;

/** A text with colour markers, drawn as plain and coloured spans (never raw HTML). */
function RichText({ text }: { text: string }) {
  const parts = parseColoredText(text);
  return (
    <span key={EDIT_VER}>
      {parts.map((p, i) => (p.color ? <span key={i} style={{ color: p.color }}>{p.text}</span> : <React.Fragment key={i}>{p.text}</React.Fragment>))}
    </span>
  );
}

function cssColorToHex(c: string): string | undefined {
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c.trim());
  if (m) return '#' + [m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('');
  const h = /^#([0-9a-f]{6})$/i.exec(c.trim());
  if (h) return '#' + h[1]!.toLowerCase();
  const s = /^#([0-9a-f]{3})$/i.exec(c.trim());
  if (s) return '#' + s[1]!.split('').map((x) => x + x).join('').toLowerCase();
  return undefined;
}

/** Reads an edited element back into text with colour markers (inherited colour = plain). */
function serializeColored(root: HTMLElement): string {
  const parts: ColoredPart[] = [];
  const walk = (node: Node, color: string | undefined) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push({ text: node.textContent ?? '', color });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.tagName === 'BR') {
      parts.push({ text: '\n' });
      return;
    }
    let c = color;
    const own = el.style?.color || el.getAttribute('color') || '';
    if (el !== root && own) c = cssColorToHex(own) ?? c;
    const block = el !== root && (el.tagName === 'DIV' || el.tagName === 'P');
    if (block && parts.length > 0 && !/\n$/.test(parts[parts.length - 1]!.text)) parts.push({ text: '\n' });
    el.childNodes.forEach((ch) => walk(ch, c));
  };
  root.childNodes.forEach((ch) => walk(ch, undefined));
  return joinColoredParts(parts);
}

const COLOR_SWATCHES = ['#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#171717'];

/** Floating colour bar shown while words are selected in an element being edited. */
function ColorToolbar({ accent }: { accent: string }) {
  const [box, setBox] = React.useState<{ x: number; y: number } | null>(null);
  React.useEffect(() => {
    const check = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setBox(null);
        return;
      }
      const node = sel.anchorNode;
      const host = (node && (node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement))?.closest('[contenteditable="true"]');
      if (!host) {
        setBox(null);
        return;
      }
      const r = sel.getRangeAt(0).getBoundingClientRect();
      setBox({ x: Math.max(8, r.left + r.width / 2 - 140), y: Math.max(8, r.top - 44) });
    };
    document.addEventListener('selectionchange', check);
    return () => document.removeEventListener('selectionchange', check);
  }, []);
  if (!box || typeof document === 'undefined') return null;
  const apply = (hex: string | null) => {
    document.execCommand('styleWithCSS', false, 'true');
    if (hex) document.execCommand('foreColor', false, hex);
    else document.execCommand('removeFormat');
  };
  return createPortal(
    <div
      style={{ position: 'fixed', left: box.x, top: box.y, zIndex: 9999 }}
      className="flex items-center gap-1 rounded-md border border-neutral-200 bg-white p-1.5 shadow-lg"
      onMouseDown={(e) => e.preventDefault()}
    >
      {[...COLOR_SWATCHES, accent].map((c, i) => (
        <button key={c + i} type="button" title={c} onMouseDown={(e) => { e.preventDefault(); apply(c); }} className="h-5 w-5 rounded-full border border-neutral-300" style={{ background: c }} />
      ))}
      <button type="button" onMouseDown={(e) => { e.preventDefault(); apply(null); }} className="ml-1 rounded border border-neutral-300 px-1.5 text-[11px] text-neutral-700">Plain</button>
    </div>,
    document.body,
  );
}

function PreviewIcon({ name, color }: { name: string; color: string }) {
  const body = ICON_PATHS[name] ?? ICON_PATHS.star!;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-7 w-7"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: body }}
    />
  );
}

function sameTarget(a: BuilderEditTarget | null | undefined, b: BuilderEditTarget): boolean {
  if (!a || a.kind !== b.kind) return false;
  if (a.kind === 'card' && b.kind === 'card') {
    const ap = a.childPath ?? [];
    const bp = b.childPath ?? [];
    return a.index === b.index && ap.length === bp.length && ap.every((v, i) => v === bp[i]);
  }
  if (a.kind === 'gridSection' && b.kind === 'gridSection') {
    return (a.part ?? 0) === (b.part ?? 0);
  }
  return true;
}

function cardKeyFromPath(path: number[]): string {
  return `card-${path.join('-')}`;
}

function targetFromPath(path: number[]): BuilderEditTarget {
  return { kind: 'card', index: path[0]!, ...(path.length > 1 ? { childPath: path.slice(1) } : {}) };
}

/**
 * Shows a starter website while the customer edits it.
 *
 * When `draft` and `onSelectTarget` are supplied, renders a click-to-edit visual preview so clicking
 * any heading, button, description, card, image, or contact block opens its editor on the left.
 * Otherwise renders the strictly sandboxed `iframe` (`sandbox=""`, `srcDoc`).
 */
export function StarterPagePreview({
  html,
  device,
  draft,
  domainName,
  selectedTarget,
  onSelectTarget,
  onResizeImage,
  onDropWidget,
  onReorderSections,
  onDropIntoContainer,
  onMoveSectionIntoContainer,
  onDuplicateSection,
  onDeleteSection,
  onDeleteOuterSection,
  onHideElement,
  onNavigatePage,
  onAddPresetSection,
  onInlineEdit,
  onDropElement,
  frameWidth,
  outerEdit = true,
}: {
  html: string;
  device: 'desktop' | 'mobile';
  /** A fixed width for the page frame (the tablet view). Only used with the desktop layout. */
  frameWidth?: number;
  /** Show the outline and delete button on outer sections (the editor shows them only while Edit is on). */
  outerEdit?: boolean;
  draft?: StarterPageContent | null;
  domainName?: string;
  selectedTarget?: BuilderEditTarget | null;
  onSelectTarget?: (target: BuilderEditTarget, measured?: { width: number; height: number }) => void;
  onResizeImage?: (targetKey: string, widthPx: number, heightPx: number) => void;
  onDropWidget?: (insertIndex?: number, placement?: 'before_hero' | 'grid' | 'after_contact') => void;
  onReorderSections?: (fromIndex: number, toIndex: number, placement?: 'before_hero' | 'grid' | 'after_contact') => void;
  onDropIntoContainer?: (parentPath: number[]) => void;
  onMoveSectionIntoContainer?: (fromIndex: number, parentPath: number[]) => void;
  onDuplicateSection?: (path: number[]) => void;
  onDeleteSection?: (path: number[]) => void;
  /** Opens another page of the site in the editor (a link to /contact, say). */
  onNavigatePage?: (path: string) => void;
  onHideElement?: (kind: 'headline' | 'tagline' | 'cta', hidden: boolean) => void;
  onDeleteOuterSection?: (target: Extract<BuilderEditTarget, { kind: OuterSectionKind }>, sectionIndices?: number[]) => void;
  onAddPresetSection?: (preset: '1-col' | '2-col' | '3-col') => void;
  onInlineEdit?: (patch: {
    field?: 'siteTitle' | 'headline' | 'tagline' | 'description' | 'ctaLabel';
    path?: number[];
    prop?: 'title' | 'body';
    value: string;
  }) => void;
  onDropElement?: (
    elementKind: 'siteTitle' | 'headline' | 'tagline' | 'cta' | 'media' | 'description' | 'contact',
    dest: { insertIndex?: number; placement?: 'before_hero' | 'grid' | 'after_contact'; containerPath?: number[] },
  ) => void;
}) {
  const [dropActive, setDropActive] = React.useState(false);
  const [dropTargetIdx, setDropTargetIdx] = React.useState<number | null>(null);
  const [dragFromIdx, setDragFromIdx] = React.useState<number | null>(null);
  const dragFromIdxRef = React.useRef<number | null>(null);
  const dragElementRef = React.useRef<'siteTitle' | 'headline' | 'tagline' | 'cta' | 'media' | 'description' | 'contact' | null>(null);
  const [dropContainerKey, setDropContainerKey] = React.useState<string | null>(null);
  const [editingKey, setEditingKey] = React.useState<string | null>(null);
  const [editVer, setEditVer] = React.useState(0);
  EDIT_VER = editVer;
  const elementDragProps = (
    elKind: 'siteTitle' | 'headline' | 'tagline' | 'cta' | 'media' | 'description' | 'contact',
  ) =>
    onDropElement
      ? {
          draggable: editingKey === null,
          onDragStart: (e: React.DragEvent) => {
            e.stopPropagation();
            dragElementRef.current = elKind;
            e.dataTransfer.effectAllowed = 'copyMove';
            e.dataTransfer.setData('text/plain', `element:${elKind}`);
          },
          onDragEnd: () => {
            dragElementRef.current = null;
            setDropActive(false);
            setDropTargetIdx(null);
            setDropContainerKey(null);
          },
        }
      : {};
  const inlineProps = (
    key: string,
    patch: { field?: 'siteTitle' | 'headline' | 'tagline' | 'description' | 'ctaLabel'; path?: number[]; prop?: 'title' | 'body' },
  ) =>
    onInlineEdit
      ? {
          contentEditable: editingKey === key,
          suppressContentEditableWarning: true,
          onDoubleClick: (e: React.MouseEvent) => {
            e.stopPropagation();
            const el = e.currentTarget as HTMLElement;
            setEditingKey(key);
            setTimeout(() => el.focus(), 0);
          },
          onBlur: (e: React.FocusEvent<HTMLElement>) => {
            if (editingKey !== key) return;
            setEditingKey(null);
            const val = serializeColored(e.currentTarget).trim();
            setEditVer((v) => v + 1);
            if (val || patch.prop === 'body' || patch.field === 'tagline' || patch.field === 'description') {
              onInlineEdit({ ...patch, value: val });
            }
          },
          onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
            if (editingKey === key && e.key === 'Enter' && !e.shiftKey && patch.prop !== 'body' && patch.field !== 'description') {
              e.preventDefault();
              e.currentTarget.blur();
            }
            if (editingKey === key && e.key === 'Escape') {
              e.preventDefault();
              setEditingKey(null);
              setEditVer((v) => v + 1);
            }
          },
        }
      : {};
  // While Edit is on, clicking the title, text or icon of a block selects just that part.
  const lastClickRef = React.useRef<HTMLElement | null>(null);
  const partElRef = React.useRef<HTMLElement | null>(null);
  const partOfClick = (container: HTMLElement): { part: 'icon' | 'title' | 'body' | 'block'; el: HTMLElement | null } => {
    let n: HTMLElement | null = lastClickRef.current;
    while (n && n !== container) {
      const tag = n.tagName;
      if (/^H[1-6]$/.test(tag)) return { part: 'title', el: n };
      if (tag === 'P' || tag === 'LI' || tag === 'UL' || tag === 'OL' || tag === 'BLOCKQUOTE' || tag === 'FIGCAPTION') return { part: 'body', el: n };
      if (tag === 'svg' || tag === 'IMG') return { part: 'icon', el: n };
      n = n.parentElement;
    }
    return { part: 'block', el: null };
  };
  const selectWithSize = (target: BuilderEditTarget, el: HTMLElement | null) => {
    if (!onSelectTarget) return;
    partElRef.current = null;
    if (!el) {
      onSelectTarget(target);
      return;
    }
    if (outerEdit && target.kind === 'contact' && !target.subTarget) {
      const hit = partOfClick(el);
      if (hit.part === 'title' || hit.part === 'body') {
        partElRef.current = hit.el;
        const r0 = el.getBoundingClientRect();
        onSelectTarget({ ...target, subTarget: hit.part }, { width: Math.round(r0.width), height: Math.round(r0.height) });
        return;
      }
    }
    if (outerEdit && target.kind === 'card' && !target.subTarget) {
      const hit = partOfClick(el);
      if (hit.part !== 'block') {
        partElRef.current = hit.el;
        const r0 = el.getBoundingClientRect();
        onSelectTarget({ ...target, subTarget: hit.part }, { width: Math.round(r0.width), height: Math.round(r0.height) });
        return;
      }
    }
    const r = el.getBoundingClientRect();
    onSelectTarget(target, { width: Math.round(r.width), height: Math.round(r.height) });
  };
  // Outline the chosen part (title, text or icon) of the selected block.
  React.useEffect(() => {
    document.querySelectorAll('.zf-part-sel').forEach((n) => n.classList.remove('zf-part-sel'));
    const el = partElRef.current;
    if (outerEdit && el && el.isConnected && (selectedTarget?.kind === 'card' || selectedTarget?.kind === 'contact') && selectedTarget.subTarget && selectedTarget.subTarget !== 'block') {
      el.classList.add('zf-part-sel');
    }
    return () => {
      document.querySelectorAll('.zf-part-sel').forEach((n) => n.classList.remove('zf-part-sel'));
    };
  }, [selectedTarget, outerEdit]);
  const startImageDrag = (
    e: React.MouseEvent,
    targetKey: string,
    imgEl: HTMLImageElement | null,
    axis: 'x' | 'y' | 'both',
  ) => {
    if (!onResizeImage || !imgEl) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const rect = imgEl.getBoundingClientRect();
    const initW = Math.round(rect.width);
    const initH = Math.round(rect.height);

    const onMove = (ev: MouseEvent) => {
      const nextW = axis === 'y' ? initW : Math.min(960, Math.max(40, Math.round(initW + (ev.clientX - startX))));
      const nextH = axis === 'x' ? initH : Math.min(800, Math.max(40, Math.round(initH + (ev.clientY - startY))));
      onResizeImage(targetKey, nextW, nextH);
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };
  if (draft && onSelectTarget) {
    const headedIdx = new Set(starterHeadedSections(draft).map((h) => h.idx));
    const accent = canvasAccent(draft);
    const mediaSrc = draft.mediaDataUrl && isSafeStarterMediaDataUrl(draft.mediaDataUrl) ? draft.mediaDataUrl : null;
    const chrome = starterChromeModel(draft);
    const heroV = draft.layout?.hero;
    const heroOn = draft.design ? resolveStarterDesign(draft.design).onA : '#ffffff';
    const heroBox: React.CSSProperties | undefined = heroV
      ? ({
          '--hv-a': accent,
          '--hv-on': heroOn,
          ...(heroV === 'image'
            ? mediaSrc
              ? { backgroundImage: `linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,.55)),url("${mediaSrc}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
              : { backgroundColor: accent }
            : {}),
        } as unknown as React.CSSProperties)
      : undefined;
    const hasCta = Boolean(draft.ctaUrl && isSafeStarterLink(draft.ctaUrl)) || Boolean(draft.ctaLabel);
    const pageAnim = draft.animation && draft.animation !== 'none' ? draft.animation : null;
    const withPageAnim = (key: string, st: StarterBlockStyle | undefined): StarterBlockStyle | undefined => {
      // The header and the footer (and their parts) never animate.
      if (key === 'headerSection' || key === 'footerSection' || key.startsWith('footer-')) return st ? { ...st, animation: undefined } : st;
      if (!pageAnim || st?.animation || key === 'siteTitle' || /-(title|body)$/.test(key)) return st;
      return { ...(st ?? {}), animation: pageAnim };
    };
    const styleFor = (key: string): StarterBlockStyle | undefined => {
      const desk = draft.styles?.[key];
      if (device !== 'mobile') return withPageAnim(key, desk);
      const mob = draft.styles?.[`mobile:${key}`];
      const merged: StarterBlockStyle | undefined = desk || mob ? { ...(desk ?? {}), ...(mob ?? {}) } : undefined;
      if (!merged) return undefined;
      const safeMob: StarterBlockStyle = { ...merged };
      if (mob?.boxWidthPx === undefined) delete safeMob.boxWidthPx;
      if (mob?.paddingLeftPx === undefined && typeof safeMob.paddingLeftPx === 'number') {
        safeMob.paddingLeftPx = Math.min(safeMob.paddingLeftPx, 20);
      }
      if (mob?.paddingRightPx === undefined && typeof safeMob.paddingRightPx === 'number') {
        safeMob.paddingRightPx = Math.min(safeMob.paddingRightPx, 20);
      }
      if (mob?.marginLeftPx === undefined && typeof safeMob.marginLeftPx === 'number') {
        safeMob.marginLeftPx = Math.min(safeMob.marginLeftPx, 16);
      }
      if (mob?.marginRightPx === undefined && typeof safeMob.marginRightPx === 'number') {
        safeMob.marginRightPx = Math.min(safeMob.marginRightPx, 16);
      }
      if (mob?.fontSizePx === undefined && key === 'headline' && typeof safeMob.fontSizePx === 'number') {
        safeMob.fontSizePx = Math.min(safeMob.fontSizePx, 34);
      }
      return withPageAnim(key, safeMob);
    };
    const pageBgPic = draft.backgroundImageDataUrl && isSafeStarterMediaDataUrl(draft.backgroundImageDataUrl) ? draft.backgroundImageDataUrl : null;
    const pageOverlay = (typeof draft.backgroundOverlayPct === 'number' ? draft.backgroundOverlayPct : 40) / 100;

    const ringClass = (t: BuilderEditTarget) =>
      `cursor-pointer rounded-lg transition hover:outline-dashed hover:outline-2 hover:outline-[#D8EC36] ${
        sameTarget(selectedTarget, t) ? 'outline outline-2 outline-[#D8EC36] bg-[#D8EC36]/5' : ''
      }`;

    const sectionRingClass = (t: Extract<BuilderEditTarget, { kind: OuterSectionKind }>) =>
      !outerEdit ? 'cursor-pointer' : `cursor-pointer transition hover:ring-2 hover:ring-inset hover:ring-[#D8EC36]/75 ${
        sameTarget(selectedTarget, t) ? 'ring-2 ring-inset ring-[#D8EC36] bg-[#D8EC36]/5' : ''
      }`;

    const outerDeleteBadge = (
      t: Extract<BuilderEditTarget, { kind: OuterSectionKind }>,
      label: string,
      sectionIndices?: number[],
    ) =>
      onDeleteOuterSection && outerEdit ? (
        <button
          type="button"
          title={`Delete ${label}`}
          onClick={(e) => {
            e.stopPropagation();
            onDeleteOuterSection(t, sectionIndices);
          }}
          className={`absolute right-2 top-2 z-20 rounded border border-red-200 bg-white/95 px-1.5 py-0.5 text-[11px] font-semibold text-red-600 shadow-sm transition hover:bg-red-50 ${
            sameTarget(selectedTarget, t) ? 'opacity-100' : 'opacity-0 group-hover/outer:opacity-100'
          }`}
        >
          ✕
        </button>
      ) : null;

    const elBadge = (k: 'headline' | 'tagline' | 'cta', label: string) =>
      onHideElement && outerEdit ? (
        <button
          type="button"
          title={`Delete ${label}`}
          onClick={(e) => {
            e.stopPropagation();
            onHideElement(k, true);
          }}
          className="absolute -right-1 -top-2 z-20 rounded border border-red-200 bg-white/95 px-1.5 py-0.5 text-[11px] font-semibold text-red-600 opacity-0 shadow-sm transition hover:bg-red-50 group-hover/el:opacity-100"
        >
          ✕
        </button>
      ) : null;
    const elRestore = (k: 'headline' | 'tagline' | 'cta', label: string) =>
      onHideElement ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onHideElement(k, false);
          }}
          className="mb-2 mr-2 rounded-[8px] border border-dashed border-neutral-300 px-4 py-2 text-[13px] italic text-neutral-400 hover:border-neutral-400"
        >
          + Add the {label} back
        </button>
      ) : null;

    const renderTopSection = (s: StarterPageSection, path: number[], inRow = false): React.ReactNode => {
      const isTop = path.length === 1;
      const idx = path[0]!;
      const styleKey = cardKeyFromPath(path);
      const target = targetFromPath(path);
      const kind = s.kind ?? 'card';
      const blockStyle = toReactStyle(styleFor(styleKey), inRow ? { flex: '1 1 200px' } : undefined);
      const iconStyle = styleFor(`${styleKey}-icon`);
      const iconAlign = iconStyle?.align ?? styleFor(styleKey)?.align ?? 'left';
      const iconJustify = iconAlign === 'center' ? 'justify-center' : iconAlign === 'right' ? 'justify-end' : 'justify-start';
      const iconColor = iconStyle?.color ?? accent;
      const titleStyle = toReactStyle(styleFor(`${styleKey}-title`));
      const bodyStyle = toReactStyle(styleFor(`${styleKey}-body`));
      const cardImg = s.imageDataUrl && isSafeStarterMediaDataUrl(s.imageDataUrl) ? s.imageDataUrl : null;
      const lines = s.body
        .split(/\r?\n/)
        .map((l) => l.replace(/^[•\-*]\s*/, '').trim())
        .filter(Boolean);

      const dragProps =
        isTop && onReorderSections
          ? {
              draggable: true,
              onDragStart: (e: React.DragEvent) => {
                e.stopPropagation();
                dragFromIdxRef.current = idx;
                e.dataTransfer.effectAllowed = 'copyMove';
                e.dataTransfer.setData('text/plain', `section:${idx}`);
                requestAnimationFrame(() => setDragFromIdx(idx));
              },
              onDragEnd: () => {
                dragFromIdxRef.current = null;
                setDragFromIdx(null);
                setDropTargetIdx(null);
                setDropContainerKey(null);
              },
            }
          : {};

      const dropProps =
        isTop && (onDropWidget || onReorderSections)
          ? {
              onDragOver: (e: React.DragEvent) => {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = dragFromIdxRef.current !== null ? 'move' : 'copy';
                setDropTargetIdx((cur) => (cur === idx ? cur : idx));
              },
              onDragLeave: () => setDropTargetIdx((cur) => (cur === idx ? null : cur)),
              onDrop: (e: React.DragEvent) => {
                e.preventDefault();
                e.stopPropagation();
                setDropActive(false);
                setDropTargetIdx(null);
                setDropContainerKey(null);
                const pl = s.placement ?? 'grid';
                const dt = e.dataTransfer.getData('text/plain');
                const elKind = dragElementRef.current ?? (dt.startsWith('element:') ? (dt.slice(8) as Parameters<NonNullable<typeof onDropElement>>[0]) : null);
                if (elKind) {
                  dragElementRef.current = null;
                  onDropElement?.(elKind, { insertIndex: idx, placement: pl });
                  return;
                }
                const from = dragFromIdxRef.current ?? (dt.startsWith('section:') ? Number(dt.slice(8)) : null);
                if (from !== null && !Number.isNaN(from)) {
                  dragFromIdxRef.current = null;
                  setDragFromIdx(null);
                  if (from !== idx || draft.sections[from]?.placement !== pl) {
                    onReorderSections?.(from, idx, pl);
                  }
                } else {
                  onDropWidget?.(idx, pl);
                }
              },
            }
          : {};
      const dragClass = isTop && onReorderSections ? 'select-none cursor-grab active:cursor-grabbing' : '';
      const dropHighlight = isTop && dropTargetIdx === idx ? 'ring-2 ring-[#D8EC36] bg-[#D8EC36]/10' : '';
      const isDraggingThis = isTop && dragFromIdx === idx ? 'opacity-50' : '';
      const FULL_BAND_KINDS = new Set(['heading', 'text', 'image', 'quote', 'accordion', 'gallery', 'stats', 'price_pills', 'reviews', 'booking_band', 'social_links', 'spacer', 'divider']);
      const isGridCardAt = (i: number) => {
        const sec = draft.sections[i];
        if (!sec || (sec.placement && sec.placement !== 'grid')) return false;
        const k = sec.kind ?? 'card';
        if (FULL_BAND_KINDS.has(k) || sec.direction === 'row') return false;
        const boxW = styleFor(`card-${i}`)?.boxWidthPx;
        return !(typeof boxW === 'number' && boxW > 460);
      };
      const isLoneTopCard = isTop && isGridCardAt(idx) && !(idx > 0 && isGridCardAt(idx - 1)) && !(idx + 1 < draft.sections.length && isGridCardAt(idx + 1));
      const spanClass =
        device === 'mobile'
          ? 'w-full'
          : isTop
            ? s.direction === 'row'
              ? ''
              : s.direction === 'column' || isLoneTopCard
                ? 'sm:col-span-full'
                : ['card', 'image_card', 'bullets', 'points'].includes(kind)
                  ? ''
                  : 'sm:col-span-full'
            : 'w-full';
      const dupBadge = (onDuplicateSection || onDeleteSection) && outerEdit ? (
        <div className="absolute right-2 top-2 z-10 flex items-center gap-1 opacity-0 transition group-hover/blk:opacity-100">
          {onDuplicateSection && (
            <button
              type="button"
              title="Duplicate block"
              onClick={(e) => {
                e.stopPropagation();
                onDuplicateSection(path);
              }}
              className="rounded border border-neutral-300 bg-white/95 px-1.5 py-0.5 text-[10px] font-medium text-neutral-700 shadow-sm hover:bg-[#D8EC36]/40"
            >
              Duplicate
            </button>
          )}
          {onDeleteSection && (
            <button
              type="button"
              title="Delete block"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteSection(path);
              }}
              className="rounded border border-red-200 bg-white/95 px-1.5 py-0.5 text-[10px] font-medium text-red-600 shadow-sm hover:bg-red-50"
            >
              ✕
            </button>
          )}
        </div>
      ) : null;
      const articleKinds = ['card', 'bullets', 'points', 'pricing_card', 'image_card'];
      const blockMarks = (
        <>
          {s.badge && articleKinds.includes(kind) && (
            <span className="absolute right-3 top-3 rounded-full px-2.5 py-0.5 text-[12px] font-bold" style={{ backgroundColor: accent, color: draft.design ? resolveStarterDesign(draft.design).onA : '#fff' }}>
              {s.badge}
            </span>
          )}
          {s.sample && (
            <span title="Sample text. Replace it before you publish." className="absolute left-2 top-2 z-10 rounded bg-amber-300 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-black">
              Sample
            </span>
          )}
        </>
      );

      if (kind === 'stats' || kind === 'price_pills' || kind === 'reviews') {
        const stats = kind === 'stats' ? parseStarterStats(s.body) : [];
        const pills = kind === 'price_pills' ? parseStarterPills(s.body) : [];
        const reviews = kind === 'reviews' ? parseStarterReviews(s.body) : [];
        const empty = stats.length + pills.length + reviews.length === 0;
        return (
          <div
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative py-2 ${s.sample ? 'pt-6' : ''} ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            {s.title && (
              <h3 className="mb-3.5 text-[20px] font-semibold text-[#171717]" style={titleStyle}>
                <RichText text={s.title} />
              </h3>
            )}
            {empty && <p className="m-0 text-sm italic text-neutral-400">Add one item per line in the block text.</p>}
            {stats.length > 0 && (
              <div className="grid gap-3.5" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', ...bodyStyle }}>
                {stats.map((x, i) => (
                  <div key={i} className="rounded-[12px] border border-[#e5e5e5] bg-[#f6f7f6] px-4 py-5 text-center">
                    <div className="text-[34px] font-extrabold leading-tight" style={{ color: accent }}>{x.value}</div>
                    <div className="mt-1.5 text-[14px] text-[#525252]">{x.label}</div>
                  </div>
                ))}
              </div>
            )}
            {pills.length > 0 && (
              <ul className="m-0 grid list-none gap-2.5 p-0" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', ...bodyStyle }}>
                {pills.map((x, i) => (
                  <li
                    key={i}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-full border border-[#e5e5e5] bg-[#f6f7f6] px-5 py-3"
                    style={x.recommended ? { borderColor: accent, boxShadow: `0 0 0 1px ${accent}` } : undefined}
                  >
                    <span>{x.label}</span>
                    <span className="font-extrabold" style={{ color: accent }}>{x.price}</span>
                    {x.recommended && (
                      <em className="basis-full text-[12px] font-bold not-italic" style={{ color: accent }}>Recommended</em>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {reviews.length > 0 && (
              <div className="grid gap-3.5" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', ...bodyStyle }}>
                {reviews.map((x, i) => (
                  <figure key={i} className="m-0 flex flex-col gap-2.5 rounded-[12px] border border-[#e5e5e5] bg-[#f6f7f6] p-5">
                    {x.rating && (
                      <div className="tracking-[2px]" style={{ color: accent }} aria-label={`${x.rating} out of 5`}>
                        {'\u2605'.repeat(x.rating)}
                        {'\u2606'.repeat(5 - x.rating)}
                      </div>
                    )}
                    <blockquote className="m-0 text-[16px] leading-relaxed">&ldquo;{x.quote}&rdquo;</blockquote>
                    {x.name && <figcaption className="mt-auto text-[14px] font-semibold text-[#525252]">{x.name}</figcaption>}
                  </figure>
                ))}
              </div>
            )}
          </div>
        );
      }

      if (kind === 'container') {
        const dir = s.direction === 'row' ? 'row' : 'column';
        const gap = typeof s.gapPx === 'number' ? s.gapPx : 12;
        const jcMap = { start: 'flex-start', center: 'center', end: 'flex-end', between: 'space-between' } as const;
        const aiMap = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' } as const;
        const cDropActive = dropContainerKey === styleKey;
        return (
          <section
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}" or drag to move`}
            style={blockStyle}
            className={`${isTop && device !== 'mobile' ? 'sm:col-span-full' : 'w-full'} group/blk relative rounded-[14px] border border-[#e5e5e5] bg-[#f6f7f6] ${device === 'mobile' ? 'p-4' : 'p-7'} ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {outerEdit && ((isTop && onReorderSections) || onDuplicateSection || onDeleteSection) && (
              <div
                className={`absolute -top-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full bg-[#D8EC36] px-2.5 py-0.5 text-[10px] font-semibold text-[#171717] shadow-md transition ${
                  sameTarget(selectedTarget, target) ? 'opacity-100' : 'opacity-0 group-hover/blk:opacity-100'
                }`}
              >
                {isTop && onReorderSections && idx > 0 && (
                  <button
                    type="button"
                    title="Move up"
                    onClick={(e) => {
                      e.stopPropagation();
                      onReorderSections(idx, idx - 1, s.placement ?? 'grid');
                    }}
                    className="rounded px-1 hover:bg-white/20"
                  >
                    ↑
                  </button>
                )}
                {isTop && onReorderSections && idx < draft.sections.length - 1 && (
                  <button
                    type="button"
                    title="Move down"
                    onClick={(e) => {
                      e.stopPropagation();
                      onReorderSections(idx, idx + 1, s.placement ?? 'grid');
                    }}
                    className="rounded px-1 hover:bg-white/20"
                  >
                    ↓
                  </button>
                )}
                {isTop && onReorderSections && (
                  <span className="cursor-grab px-1 opacity-90" title="Drag container">
                    ⋮⋮
                  </span>
                )}
                {onDuplicateSection && (
                  <button
                    type="button"
                    title="Duplicate container"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicateSection(path);
                    }}
                    className="rounded px-1 hover:bg-white/20"
                  >
                    ❐
                  </button>
                )}
                {onDeleteSection && (
                  <button
                    type="button"
                    title="Delete container"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSection(path);
                    }}
                    className="rounded px-1 text-[#D8EC36] hover:bg-white/20"
                  >
                    ✕
                  </button>
                )}
              </div>
            )}
            <div className="min-w-0">
              <h3
                {...inlineProps(`${styleKey}-title`, { path, prop: 'title' })}
                className="mb-1 text-[20px] font-semibold outline-none"
              >
                <RichText text={s.title} />
              </h3>
              {s.body && (
                <p
                  {...inlineProps(`${styleKey}-body`, { path, prop: 'body' })}
                  className="m-0 whitespace-pre-line text-[15px] text-[#525252] outline-none"
                  style={{ color: blockStyle?.color }}
                >
                  <RichText text={s.body} />
                </p>
              )}
            </div>
            {(s.children?.length ?? 0) > 0 && (
              <div
                className="mt-4 flex flex-wrap"
                style={{
                  flexDirection: dir,
                  gap: `${gap}px`,
                  justifyContent: jcMap[s.justifyContent ?? 'start'],
                  alignItems: aiMap[s.alignItems ?? 'stretch'],
                }}
              >
                {s.children!.map((ch, ci) => renderTopSection(ch, [...path, ci], dir === 'row'))}
              </div>
            )}
            {(onDropIntoContainer || onMoveSectionIntoContainer) && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropContainerKey((cur) => (cur === styleKey ? cur : styleKey));
                  setDropTargetIdx((cur) => (cur === null ? cur : null));
                }}
                onDragLeave={(e) => {
                  e.stopPropagation();
                  setDropContainerKey((cur) => (cur === styleKey ? null : cur));
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropActive(false);
                  setDropTargetIdx(null);
                  setDropContainerKey(null);
                  const dt = e.dataTransfer.getData('text/plain');
                  const elKind = dragElementRef.current ?? (dt.startsWith('element:') ? (dt.slice(8) as Parameters<NonNullable<typeof onDropElement>>[0]) : null);
                  if (elKind) {
                    dragElementRef.current = null;
                    onDropElement?.(elKind, { containerPath: path });
                    return;
                  }
                  const from = dragFromIdxRef.current ?? (dt.startsWith('section:') ? Number(dt.slice(8)) : null);
                  if (from !== null && !Number.isNaN(from)) {
                    dragFromIdxRef.current = null;
                    setDragFromIdx(null);
                    if (from !== path[0]) {
                      onMoveSectionIntoContainer?.(from, path);
                    }
                  } else {
                    onDropIntoContainer?.(path);
                  }
                }}
                className={`mt-4 rounded-lg border border-dashed px-3 py-2 text-center text-[11px] font-medium transition ${
                  cDropActive
                    ? 'border-[#D8EC36] bg-[#D8EC36]/30 text-neutral-900'
                    : 'border-neutral-300/80 text-neutral-500 hover:border-[#D8EC36] hover:bg-[#D8EC36]/10'
                }`}
              >
                + Drop widget or container inside ({dir === 'row' ? 'Left → Right' : 'Top ↓ Bottom'})
              </div>
            )}
          </section>
        );
      }

      if (kind === 'button') {
        const align = styleFor(styleKey)?.align ?? 'left';
        return (
          <div
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            className={`${spanClass} group/blk relative py-1 ${dragClass} ${dropHighlight} ${isDraggingThis}`}
            style={{ textAlign: align }}
          >
            {dupBadge}
            {blockMarks}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                selectWithSize(target, e.currentTarget);
              }}
              style={toReactStyle(styleFor(styleKey), { backgroundColor: accent, color: '#ffffff' })}
              className={`inline-block rounded-[8px] px-6 py-3 text-[15px] font-semibold transition ${ringClass(target)}`}
            >
              {s.title || 'Click Here'}
            </button>
          </div>
        );
      }

      if (kind === 'divider') {
        return (
          <div
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title="Click to edit Divider"
            className={`${spanClass} group/blk relative py-3 ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            <hr
              className="m-0 border-0 border-t-2 border-[#e5e5e5]"
              style={{ borderColor: blockStyle?.color ?? blockStyle?.backgroundColor ?? '#e5e5e5' }}
            />
          </div>
        );
      }

      if (kind === 'spacer') {
        const h = styleFor(styleKey)?.boxHeightPx ?? 32;
        return (
          <div
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Spacer (${h}px) — click to adjust height`}
            style={{ ...blockStyle, height: `${h}px` }}
            className={`${spanClass} group/blk relative flex items-center justify-center rounded-lg border border-dashed border-neutral-300/70 bg-neutral-50/40 text-[10px] font-medium text-neutral-400 ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            <span>Spacer ({h}px)</span>
          </div>
        );
      }

      if (kind === 'quote') {
        return (
          <blockquote
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative m-0 rounded-[12px] border border-[#e5e5e5] border-l-4 bg-[#f6f7f6] px-6 py-5 ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            <p
              {...inlineProps(`${styleKey}-body`, { path, prop: 'body' })}
              className="m-0 mb-2 text-[17px] italic text-[#171717] outline-none"
              style={{ color: blockStyle?.color }}
            >
              “<RichText text={s.body} />”
            </p>
            <cite
              {...inlineProps(`${styleKey}-title`, { path, prop: 'title' })}
              className="text-[13px] font-semibold not-italic text-[#525252] outline-none"
            >
              — <RichText text={s.title} />
            </cite>
          </blockquote>
        );
      }

      if (kind === 'accordion') {
        return (
          <div
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative rounded-[12px] border border-[#e5e5e5] bg-[#f6f7f6] px-5 py-4 ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            <details open>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[16px] font-semibold text-[#171717] [&::-webkit-details-marker]:hidden" style={titleStyle}>
                <span><RichText text={s.title} /></span>
                <span aria-hidden className="inline-flex h-7 w-7 flex-none items-center justify-center rounded-full text-[22px] font-normal leading-none [details[open]_&]:hidden">+</span>
                <span aria-hidden className="hidden h-7 w-7 flex-none items-center justify-center rounded-full text-[22px] font-normal leading-none [details[open]_&]:inline-flex">×</span>
              </summary>
              <p
                {...inlineProps(`${styleKey}-body`, { path, prop: 'body' })}
                className="mt-2.5 whitespace-pre-line text-[14px] text-[#525252] outline-none"
                style={{ color: blockStyle?.color, ...bodyStyle }}
              >
                <RichText text={s.body} />
              </p>
            </details>
          </div>
        );
      }

      if (kind === 'social_links') {
        const items = parseSocialLinks(s.body);
        const align = styleFor(styleKey)?.align ?? 'left';
        const justifyClass = align === 'center' ? 'justify-center' : align === 'right' ? 'justify-end' : 'justify-start';
        const socialSvg = SOCIAL_SVG_NODES;
        return (
          <div
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative py-2 px-1.5 ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            {s.title && (
              <h3 className="mb-2.5 text-[16px] font-semibold text-[#171717]" style={titleStyle}>
                <RichText text={s.title} />
              </h3>
            )}
            <div className={`flex flex-wrap items-center gap-2.5 ${justifyClass}`}>
              {items.map((item, i) => (
                <a
                  key={`${item.platform}-${i}`}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  draggable={false}
                  onClick={(e) => e.preventDefault()}
                  aria-label={item.platform}
                  title={`${item.platform}: ${item.url}`}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#e5e5e5] bg-[#f6f7f6] text-[#171717] transition hover:border-[#D8EC36] hover:bg-[#D8EC36]/25"
                  style={bodyStyle}
                >
                  <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    {socialSvg[item.platform]}
                  </svg>
                </a>
              ))}
              {items.length === 0 && (
                <span className="text-xs text-neutral-400">Add social links in Edit Fields</span>
              )}
            </div>
          </div>
        );
      }

      if (kind === 'heading') {
        return (
          <div
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} zf-head group/blk relative ${s.placement === 'after_contact' ? 'py-0.5 px-2' : 'py-2 px-1.5'} ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            <div className={s.direction === 'row' ? 'flex flex-wrap items-baseline gap-x-3 gap-y-1' : ''}>
              <h2 className="text-[26px] font-bold tracking-tight" style={{ fontSize: blockStyle?.fontSize, fontWeight: blockStyle?.fontWeight, ...titleStyle }}><RichText text={s.title} /></h2>
              {s.body && <p className={s.direction === 'row' ? 'm-0 text-[15px] text-[#525252]' : 'mt-1 text-[15px] text-[#525252]'} style={{ color: blockStyle?.color, ...bodyStyle }}><RichText text={s.body} /></p>}
            </div>
          </div>
        );
      }

      if (kind === 'text') {
        return (
          <div
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative ${s.placement === 'after_contact' ? 'py-0.5 px-2' : 'py-2 px-1.5'} ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            <div className={s.direction === 'row' ? 'flex flex-wrap items-baseline gap-x-3 gap-y-1' : ''}>
              <h3
                className={s.direction === 'row' ? 'm-0 text-[18px] font-semibold' : 'mb-1.5 text-[18px] font-semibold'}
                style={{ fontSize: blockStyle?.fontSize, fontWeight: blockStyle?.fontWeight, ...titleStyle }}
              >
                <RichText text={s.title} />
              </h3>
              <p
                className="m-0 whitespace-pre-line text-[15px] text-[#525252]"
                style={{ color: blockStyle?.color, fontSize: blockStyle?.fontSize, ...bodyStyle }}
              >
                <RichText text={s.body} />
              </p>
            </div>
          </div>
        );
      }

      if (kind === 'gallery') {
        const cols = s.galleryColumns && s.galleryColumns >= 2 && s.galleryColumns <= 4 ? s.galleryColumns : 3;
        const imgs = (s.galleryImages ?? []).filter((g) => isSafeStarterMediaDataUrl(g.imageDataUrl));
        const colClass =
          device === 'mobile'
            ? 'grid-cols-1'
            : cols === 4
              ? 'grid-cols-2 sm:grid-cols-4'
              : cols === 2
                ? 'grid-cols-1 sm:grid-cols-2'
                : 'grid-cols-1 sm:grid-cols-3';
        return (
          <div
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative py-2 px-1.5 ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            {s.title && (
              <h3 className="mb-1 text-[18px] font-semibold text-[#171717]" style={titleStyle}>
                <RichText text={s.title} />
              </h3>
            )}
            {s.body && (
              <p className="mb-3 text-[14px] text-[#525252]" style={bodyStyle}>
                <RichText text={s.body} />
              </p>
            )}
            {s.galleryZoom && imgs.length > 0 && (
              <p className="mb-2 text-[11px] italic text-[#737373]">Visitors can click a photo to enlarge it.</p>
            )}
            {imgs.length > 0 ? (
              <div
                className={`grid gap-3 ${s.galleryLayout === 'feature' && imgs.length >= 2 && device !== 'mobile' ? '' : colClass}`}
                style={s.galleryLayout === 'feature' && imgs.length >= 2 && device !== 'mobile' ? { gridTemplateColumns: '2fr 1fr' } : undefined}
              >
                {imgs.map((g, i) => (
                  <figure key={i} className="m-0" style={s.galleryLayout === 'feature' && imgs.length >= 2 && i === 0 && device !== 'mobile' ? { gridRow: 'span 3' } : undefined}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={g.imageDataUrl}
                      alt={g.caption || s.title}
                      style={toImageReactStyle(styleFor(styleKey))}
                      className={`block w-full rounded-[10px] border border-[#e5e5e5] object-cover ${
                        s.galleryLayout === 'feature' && imgs.length >= 2 && i === 0 && device !== 'mobile' ? 'h-full min-h-[280px]' : 'aspect-[4/3] h-auto'
                      }`}
                    />
                    {g.caption && (
                      <figcaption className="mt-1 text-[13px] text-[#525252]">{g.caption}</figcaption>
                    )}
                  </figure>
                ))}
              </div>
            ) : (
              <div
                className={`grid gap-3 ${s.galleryLayout === 'feature' && cols >= 2 && device !== 'mobile' ? '' : colClass}`}
                style={s.galleryLayout === 'feature' && cols >= 2 && device !== 'mobile' ? { gridTemplateColumns: '2fr 1fr' } : undefined}
              >
                {Array.from({ length: cols }).map((_, i) => (
                  <div
                    key={i}
                    style={s.galleryLayout === 'feature' && cols >= 2 && i === 0 && device !== 'mobile' ? { gridRow: `span ${cols - 1}` } : undefined}
                    className={`flex items-center justify-center rounded-[10px] border border-dashed border-[#d4d4d4] bg-[#f6f7f6] text-xs text-[#737373] ${
                      s.galleryLayout === 'feature' && cols >= 2 && i === 0 && device !== 'mobile' ? 'h-full min-h-[260px]' : 'h-[130px]'
                    }`}
                  >
                    Photo {i + 1} (click to upload)
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      }

      if (kind === 'image') {
        return (
          <figure
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              onSelectTarget(target);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative m-0 ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            {cardImg ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={cardImg}
                alt={s.title}
                style={toImageReactStyle(styleFor(styleKey))}
                className="block max-h-[340px] w-full rounded-[12px] border border-[#e5e5e5] object-cover"
              />
            ) : (
              <div className="flex h-40 items-center justify-center rounded-[12px] border border-dashed border-[#d4d4d4] bg-[#f6f7f6] text-xs text-[#737373]">
                Click to upload an image
              </div>
            )}
            <figcaption className="mt-2 flex flex-col gap-0.5 text-[14px] text-[#525252]">
              <strong className="text-[#171717]" style={{ color: blockStyle?.color, ...titleStyle }}><RichText text={s.title} /></strong>
              {s.body && <span style={bodyStyle}><RichText text={s.body} /></span>}
            </figcaption>
          </figure>
        );
      }

      if (kind === 'image_card') {
        return (
          <article
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative rounded-[12px] zf-card border border-[#e5e5e5] bg-[#f6f7f6] p-[22px] ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            {cardImg ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={cardImg}
                alt={s.title}
                style={toImageReactStyle(styleFor(styleKey))}
                className="mb-3 block h-40 w-full rounded-[8px] object-cover"
              />
            ) : (
              <div className="mb-3 flex h-32 items-center justify-center rounded-[8px] border border-dashed border-[#d4d4d4] bg-white text-xs text-[#737373]">
                Click to upload card image
              </div>
            )}
            <h3 className="mb-1.5 text-[18px] font-semibold" style={titleStyle}><RichText text={s.title} /></h3>
            <p className="m-0 text-[15px] text-[#525252]" style={{ color: blockStyle?.color, ...bodyStyle }}><RichText text={s.body} /></p>
          </article>
        );
      }

      if (kind === 'bullets') {
        const items = lines.length ? lines : s.body ? [s.body] : [];
        return (
          <article
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative rounded-[12px] zf-card border border-[#e5e5e5] bg-[#f6f7f6] p-[22px] ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            <div className={`flex ${iconJustify}`}>
            {cardImg ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={cardImg}
                alt={s.title}
                style={toImageReactStyle(styleFor(styleKey))}
                className="block h-10 w-10 rounded-lg object-cover"
              />
            ) : (
              <PreviewIcon name={s.icon} color={iconColor} />
            )}
            </div>
            <h3 className="mb-2 mt-3 text-[18px] font-semibold" style={titleStyle}><RichText text={s.title} /></h3>
            <ul className="m-0 list-disc space-y-1 pl-5 text-[15px] text-[#525252]" style={{ color: blockStyle?.color, ...bodyStyle }}>
              {items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </article>
        );
      }

      if (kind === 'points') {
        const items = lines.length ? lines : s.body ? [s.body] : [];
        return (
          <article
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize(target, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative rounded-[12px] zf-card border border-[#e5e5e5] bg-[#f6f7f6] p-[22px] ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            <div className={`flex ${iconJustify}`}>
            {cardImg ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={cardImg}
                alt={s.title}
                style={toImageReactStyle(styleFor(styleKey))}
                className="block h-10 w-10 rounded-lg object-cover"
              />
            ) : (
              <PreviewIcon name={s.icon} color={iconColor} />
            )}
            </div>
            <h3 className="mb-2 mt-3 text-[18px] font-semibold" style={titleStyle}><RichText text={s.title} /></h3>
            <ul className="m-0 list-none space-y-1.5 p-0 text-[15px] text-[#525252]" style={{ color: blockStyle?.color, ...bodyStyle }}>
              {items.map((item, i) => {
                const ptAlign = styleFor(`${styleKey}-body`)?.align ?? styleFor(styleKey)?.align;
                const ptJustify = ptAlign === 'center' ? 'justify-center' : ptAlign === 'right' ? 'justify-end' : '';
                return (
                  <li key={i} className={`flex items-start gap-2 ${ptJustify}`}>
                    <span className="font-bold" style={{ color: accent }}>&#10003;</span>
                    <span>{item}</span>
                  </li>
                );
              })}
            </ul>
          </article>
        );
      }

      if (kind === 'booking_band') {
        const tk = draft.design ? resolveStarterDesign(draft.design) : null;
        const bandBg = tk && s.tone === 'secondary' ? tk.a2 : tk && s.tone === 'highlight' ? tk.hl : accent;
        const bandFg = tk && (s.tone === 'secondary' || s.tone === 'highlight') ? readableOn(bandBg) : tk ? tk.onA : '#ffffff';
        const bandAlign = styleFor(styleKey)?.align;
        const btnSt = styleFor(`${styleKey}-button`);
        const btnStyle = toReactStyle(btnSt);
        const flexDirClass =
          bandAlign === 'center'
            ? 'flex-col items-center text-center'
            : bandAlign === 'right'
              ? 'flex-col items-end text-right'
              : 'flex-wrap items-center justify-between';
        const cardTarget = target as Extract<BuilderEditTarget, { kind: 'card' }>;
        return (
          <div
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize({ ...cardTarget, subTarget: 'block' }, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={{ background: bandBg, color: bandFg, ...blockStyle }}
            className={`${spanClass} group/blk relative flex ${flexDirClass} gap-4 rounded-[18px] px-8 py-7 ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            <div className={bandAlign === 'center' || bandAlign === 'right' ? 'w-full' : 'min-w-[200px] flex-1'}>
              <h3
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTarget?.({ ...cardTarget, subTarget: 'title' });
                }}
                title="Click to edit Heading style & alignment"
                className="m-0 cursor-pointer rounded px-1 -mx-1 text-[24px] font-semibold hover:ring-1 hover:ring-[#D8EC36]"
                style={titleStyle}
              >
                <RichText text={s.title} />
              </h3>
              {s.body && (
                <p
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectTarget?.({ ...cardTarget, subTarget: 'body' });
                  }}
                  title="Click to edit Description style & alignment"
                  className={`m-0 mt-1 max-w-[560px] cursor-pointer rounded px-1 -mx-1 opacity-90 hover:ring-1 hover:ring-[#D8EC36] ${
                    bandAlign === 'center' || titleStyle?.textAlign === 'center' || bodyStyle?.textAlign === 'center' ? 'mx-auto' : ''
                  }`}
                  style={bodyStyle}
                >
                  <RichText text={s.body} />
                </p>
              )}
            </div>
            <div className={btnSt?.align ? 'w-full' : 'shrink-0'} style={btnSt?.align ? { textAlign: btnSt.align } : undefined}>
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTarget?.({ ...cardTarget, subTarget: 'button' });
                }}
                title="Click to edit Button style & alignment"
                className="inline-block cursor-pointer whitespace-nowrap rounded-[8px] px-5 py-2.5 text-[14px] font-semibold hover:ring-2 hover:ring-[#D8EC36]"
                style={{ backgroundColor: bandFg, color: bandBg, ...btnStyle }}
              >
                {s.ctaLabel || 'Get in touch'}
              </span>
            </div>
          </div>
        );
      }

      if (kind === 'pricing_card') {
        const items = lines.length ? lines : s.body ? [s.body] : [];
        const btnSt = styleFor(`${styleKey}-button`);
        const btnStyle = toReactStyle(btnSt);
        const cardTarget = target as Extract<BuilderEditTarget, { kind: 'card' }>;
        return (
          <article
            key={styleKey}
            {...dragProps}
            {...dropProps}
            onClick={(e) => {
              e.stopPropagation();
              selectWithSize({ ...cardTarget, subTarget: 'block' }, e.currentTarget);
            }}
            title={`Click to edit "${s.title}"`}
            style={blockStyle}
            className={`${spanClass} group/blk relative flex flex-col rounded-[12px] zf-card border border-[#e5e5e5] bg-[#f6f7f6] p-[22px] ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
          >
            {dupBadge}
            {blockMarks}
            <h3
              onClick={(e) => {
                e.stopPropagation();
                onSelectTarget?.({ ...cardTarget, subTarget: 'title' });
              }}
              className="m-0 cursor-pointer rounded px-1 -mx-1 text-[18px] font-semibold text-[#171717] hover:ring-1 hover:ring-[#D8EC36]"
              style={titleStyle}
            >
              <RichText text={s.title} />
            </h3>
            {s.priceLabel && (
              <div className="mt-2 text-[28px] font-extrabold leading-tight" style={{ color: accent }}>
                {s.priceLabel}
              </div>
            )}
            <ul
              onClick={(e) => {
                e.stopPropagation();
                onSelectTarget?.({ ...cardTarget, subTarget: 'body' });
              }}
              className="mt-3 mb-4 cursor-pointer list-none space-y-1.5 rounded p-1 -m-1 p-0 text-[15px] text-[#525252] hover:ring-1 hover:ring-[#D8EC36]"
              style={{ color: blockStyle?.color, ...bodyStyle }}
            >
              {items.map((item, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="font-bold" style={{ color: accent }}>&#10003;</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="mt-auto pt-2" style={btnSt?.align ? { textAlign: btnSt.align } : undefined}>
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTarget?.({ ...cardTarget, subTarget: 'button' });
                }}
                className="inline-block w-full cursor-pointer rounded-[8px] px-4 py-2.5 text-center text-[14px] font-semibold text-white hover:ring-2 hover:ring-[#D8EC36]"
                style={{ backgroundColor: accent, ...btnStyle }}
              >
                {s.ctaLabel || 'Get Started'}
              </span>
            </div>
          </article>
        );
      }

      return (
        <article
          key={styleKey}
          {...dragProps}
          {...dropProps}
          onClick={(e) => {
            e.stopPropagation();
            selectWithSize(target, e.currentTarget);
          }}
          title={`Click to edit "${s.title}"`}
          style={blockStyle}
          className={`${spanClass} group/blk relative rounded-[12px] zf-card border border-[#e5e5e5] bg-[#f6f7f6] p-[22px] ${dragClass} ${dropHighlight} ${isDraggingThis} ${ringClass(target)}`}
        >
          {dupBadge}
            {blockMarks}
          <div className={s.direction === 'row' ? 'flex items-start gap-3.5' : ''}>
            <div className={`shrink-0 flex ${iconJustify}`}>
              {cardImg ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={cardImg}
                  alt={s.title}
                  style={toImageReactStyle(styleFor(styleKey))}
                  className="block h-10 w-10 rounded-lg object-cover"
                />
              ) : (
                <PreviewIcon name={s.icon} color={iconColor} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h3
                className={s.direction === 'row' ? 'mb-1 text-[18px] font-semibold' : 'mb-1.5 mt-3 text-[18px] font-semibold'}
                style={{ fontSize: blockStyle?.fontSize, fontWeight: blockStyle?.fontWeight, ...titleStyle }}
              >
                <RichText text={s.title} />
              </h3>
              <p className="m-0 text-[15px] text-[#525252]" style={{ color: blockStyle?.color, fontSize: blockStyle?.fontSize, ...bodyStyle }}><RichText text={s.body} /></p>
            </div>
          </div>
        </article>
      );
    };

    const beforeHeroItems = draft.sections
      .map((s, idx) => ({ s, idx }))
      .filter(({ s }) => s.placement === 'before_hero');
    const gridItems = draft.sections
      .map((s, idx) => ({ s, idx }))
      .filter(({ s }) => !s.placement || s.placement === 'grid');
    const afterContactItems = draft.sections
      .map((s, idx) => ({ s, idx }))
      .filter(({ s }) => s.placement === 'after_contact');

    return (
      <div
        onDragOver={(e) => {
          if (onDropWidget || dragFromIdxRef.current !== null) {
            e.preventDefault();
            setDropActive((cur) => (cur ? cur : true));
          }
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={(e) => {
          const from = dragFromIdxRef.current;
          if (from !== null) {
            e.preventDefault();
            dragFromIdxRef.current = null;
            setDragFromIdx(null);
            setDropActive(false);
            setDropTargetIdx(null);
            setDropContainerKey(null);
            const endIdx = Math.max(0, draft.sections.length - 1);
            if (from !== endIdx) onReorderSections?.(from, endIdx);
            return;
          }
          if (onDropWidget) {
            e.preventDefault();
            setDropActive(false);
            onDropWidget();
          }
        }}
        className={`flex flex-1 min-h-0 justify-center overflow-hidden rounded-xl border bg-neutral-100 transition dark:bg-neutral-900 ${
          dropActive ? 'border-[#D8EC36] ring-2 ring-[#D8EC36]/50' : 'border-neutral-200 dark:border-neutral-800'
        } ${device === 'mobile' || frameWidth ? 'p-4 sm:p-6' : 'p-0'}`}
      >
        <div
          data-builder-preview="true"
          data-edit-off={outerEdit ? undefined : 'true'}
          onClickCapture={(e) => {
            if (!outerEdit) {
              // Edit is off: the preview is view-only, nothing can be selected.
              e.stopPropagation();
              e.preventDefault();
              return;
            }
            lastClickRef.current = e.target as HTMLElement;
          }}
          className={`${draft.design ? 'zf-canvas zf-root ' : ''}h-[560px] lg:h-full overflow-y-auto bg-white text-[#171717] ${
            device === 'mobile' || frameWidth ? 'rounded-2xl border border-neutral-300 shadow-lg' : 'w-full'
          }`}
          style={{
            width: device === 'mobile' ? 390 : frameWidth ?? '100%',
            maxWidth: '100%',
            ...(pageBgPic
              ? {
                  backgroundImage: `linear-gradient(rgba(255,255,255,${pageOverlay}),rgba(255,255,255,${pageOverlay})),url("${pageBgPic}")`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                  backgroundAttachment: 'local',
                }
              : {}),
          }}
        >
          <style>{PREVIEW_KEYFRAMES}</style>
          {onInlineEdit && <ColorToolbar accent={canvasAccent(draft)} />}
          {draft.design && <style>{canvasDesignCss(draft.design)}</style>}
          {draft.layout && <style>{HERO_VARIANT_CSS}</style>}
          <style>{'[data-bandfg] .zf-head h2,[data-bandfg] .zf-head p,[data-bandfg] .zf-text{color:var(--bandfg)}'}</style>
          {draft.layout && <style>{layoutVariantCss(draft.layout, { card: '.zf-canvas .zf-card', head: '.zf-canvas .zf-head', icon: '.zf-canvas .zf-card .shrink-0>svg', v: (n) => `--zf-${n}` })}</style>}
          {draft.siteFont && FONT_STACKS[draft.siteFont] && (
            <style>{`[data-builder-preview] :is(h1,h2,h3,h4,h5,h6,p,a,li,span,div,button,input,textarea,label,summary,small,blockquote,figcaption){font-family:${FONT_STACKS[draft.siteFont]}}`}</style>
          )}
          {chrome?.footer.layout === 'dark' && <style>{DARK_FOOTER_CSS}</style>}
          {!styleFor('headerSection')?.hidden && (
          <header
            onClick={(e) => {
              e.stopPropagation();
              onSelectTarget({ kind: 'headerSection' });
            }}
            style={{
              ...(chrome?.header.sticky ? { backgroundColor: 'var(--zf-bg, #fff)' } : {}),
              ...toReactStyle(styleFor('headerSection')),
            }}
            title={chrome?.header.sticky ? 'This header stays at the top while visitors scroll — click to edit Header' : 'Click to edit Header'}
            className={`relative group/outer ${chrome?.header.sticky ? 'sticky top-0 z-20 ' : ''}border-b border-[#e5e5e5] transition ${sectionRingClass({ kind: 'headerSection' })} ${
              dropTargetIdx === -1 ? 'ring-2 ring-inset ring-[#D8EC36] bg-[#D8EC36]/10' : ''
            }`}
            onDragOver={(e) => {
              if (onDropWidget || dragFromIdxRef.current !== null) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = dragFromIdxRef.current !== null ? 'move' : 'copy';
                setDropTargetIdx(-1);
              }
            }}
            onDragLeave={() => setDropTargetIdx((cur) => (cur === -1 ? null : cur))}
            onDrop={(e) => {
              const from = dragFromIdxRef.current;
              if (from !== null) {
                e.preventDefault();
                e.stopPropagation();
                dragFromIdxRef.current = null;
                setDragFromIdx(null);
                setDropActive(false);
                setDropTargetIdx(null);
                onReorderSections?.(from, 0, 'before_hero');
                return;
              }
              if (onDropWidget) {
                e.preventDefault();
                e.stopPropagation();
                setDropActive(false);
                setDropTargetIdx(null);
                onDropWidget(0, 'before_hero');
              }
            }}
          >
            <div
              className={`mx-auto flex min-h-[64px] max-w-[960px] items-center ${device === 'mobile' ? 'flex-wrap px-4 py-2' : 'px-6'} ${
                (() => {
                  const hdrAlign = styleFor('headerSection')?.align;
                  const isStacked = chrome && chrome.header.layout !== 'left' && chrome.header.layout !== 'center';
                  if (hdrAlign) {
                    if (isStacked) {
                      return `flex-col justify-center gap-2 py-3 ${
                        hdrAlign === 'center' ? 'items-center' : hdrAlign === 'right' ? 'items-end' : 'items-start'
                      }`;
                    }
                    return `${device === 'mobile' ? 'gap-2' : 'gap-6'} ${
                      hdrAlign === 'center'
                        ? 'justify-center'
                        : hdrAlign === 'right'
                          ? 'justify-end'
                          : chrome?.header.layout === 'left'
                            ? 'justify-between'
                            : 'justify-start'
                    }`;
                  }
                  if (chrome) {
                    return chrome.header.layout === 'left'
                      ? `justify-between ${device === 'mobile' ? 'gap-2' : 'gap-6'}`
                      : chrome.header.layout === 'center'
                        ? `justify-center ${device === 'mobile' ? 'gap-2' : 'gap-6'}`
                        : 'flex-col justify-center gap-2 py-3';
                  }
                  return styleFor('siteTitle')?.align === 'center'
                    ? 'justify-center'
                    : styleFor('siteTitle')?.align === 'right'
                      ? 'justify-end'
                      : 'justify-start';
                })()
              }`}
            >
              <button
                type="button"
                {...elementDragProps('siteTitle')}
                title="Click to edit Site Title or drag to place in a section"
                onClick={(e) => {
                  e.stopPropagation();
                  selectWithSize({ kind: 'siteTitle' }, e.currentTarget);
                }}
                style={toReactStyle(styleFor('siteTitle'))}
                className={`select-none cursor-grab active:cursor-grabbing px-2 py-1 text-left text-[18px] font-bold ${ringClass({ kind: 'siteTitle' })}`}
              >
                {chrome?.header.logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={chrome.header.logo.src} alt={chrome.header.logo.alt} style={{ height: chrome.header.logo.height, width: 'auto', maxWidth: 240 }} className="block object-contain" />
                ) : (
                  draft.siteTitle || 'Site Title'
                )}
              </button>
              {chrome && chrome.header.menu.length > 0 && (
                device === 'mobile' ? (
                  <span aria-label="Menu" className="inline-flex items-center justify-center rounded-lg border border-[#e5e5e5] p-1.5 text-[#171717]">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <path d="M4 6h16M4 12h16M4 18h16" />
                    </svg>
                  </span>
                ) : (
                  <nav className="flex flex-wrap items-center gap-5 text-[15px] font-medium text-[#525252]" aria-label="Menu preview">
                    {chrome.header.menu.map((l, i) => (
                      <span
                        key={`${l.href}-${i}`}
                        onClick={() => {
                          if (/^\/[a-z0-9]/.test(l.href) && !l.href.includes('#')) onNavigatePage?.(l.href);
                          const id = l.href.startsWith('#') ? l.href.slice(1) : l.href.startsWith('/#') ? l.href.slice(2) : null;
                          if (id) document.querySelector(`[data-zanchor="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                      >
                        {l.label}
                      </span>
                    ))}
                  </nav>
                )
              )}
              {chrome?.header.button && (
                <span
                  className={`rounded-lg font-semibold ${device === 'mobile' ? 'whitespace-nowrap px-3 py-1.5 text-[12px]' : 'px-4 py-2 text-[14px]'}`}
                  style={{ backgroundColor: accent, color: draft.design ? resolveStarterDesign(draft.design).onA : '#fff' }}
                >
                  {chrome.header.button.label}
                </span>
              )}
              {outerDeleteBadge({ kind: 'headerSection' }, 'Header section')}
            </div>
          </header>
          )}

          <main>
            {beforeHeroItems.length > 0 && (
              <section
                className={`mx-auto grid max-w-[960px] gap-4 px-6 pt-7 ${
                  device === 'mobile' ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
                }`}
              >
                {beforeHeroItems.map(({ s, idx }) => renderTopSection(s, [idx]))}
              </section>
            )}
            {!styleFor('heroSection')?.hidden && (
            <section
              data-zanchor="home"
              onClick={(e) => {
                e.stopPropagation();
                onSelectTarget({ kind: 'heroSection' });
              }}
              title="Click to edit outer Hero section (background, color, padding)"
              style={{ ...heroBox, ...toReactStyle(styleFor('heroSection')) }}
              className={`relative group/outer ${heroV ? `zf-hv zf-hv-${heroV}${heroV === 'image' && mediaSrc ? ' zf-hv-photo' : ''}${device === 'mobile' ? ' zf-hv-m' : ''} ` : ''}py-14 transition ${beforeHeroItems.length > 0 ? 'border-t border-[#e5e5e5]' : ''} ${sectionRingClass({ kind: 'heroSection' })} ${dropTargetIdx === 0 ? 'ring-2 ring-inset ring-[#D8EC36] bg-[#D8EC36]/5' : ''}`}
              onDragOver={(e) => {
                if (onDropWidget || dragFromIdxRef.current !== null) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = dragFromIdxRef.current !== null ? 'move' : 'copy';
                  setDropTargetIdx(0);
                }
              }}
              onDragLeave={() => setDropTargetIdx(null)}
              onDrop={(e) => {
                const from = dragFromIdxRef.current;
                if (from !== null) {
                  e.preventDefault();
                  e.stopPropagation();
                  dragFromIdxRef.current = null;
                  setDragFromIdx(null);
                  setDropActive(false);
                  setDropTargetIdx(null);
                  if (from !== 0) onReorderSections?.(from, 0);
                  return;
                }
                if (onDropWidget) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropActive(false);
                  setDropTargetIdx(null);
                  onDropWidget(0);
                }
              }}
            >
              <div className={`${heroV ? 'zf-hv-inner ' : ''}mx-auto max-w-[960px] px-6`}>
                {styleFor('headline')?.hidden ? elRestore('headline', 'headline') : (
                <div className="group/el relative">
                {elBadge('headline', 'headline')}
                <h1
                  {...elementDragProps('headline')}
                  {...inlineProps('headline', { field: 'headline' })}
                  onClick={(e) => {
                    e.stopPropagation();
                    selectWithSize({ kind: 'headline' }, e.currentTarget);
                  }}
                  title="Click to edit Headline or drag into a container"
                  style={{ ...toReactStyle(styleFor('headline')), ...(editingKey === 'headline' ? { userSelect: 'text' as const, cursor: 'text' } : {}) }}
                  className={`select-none cursor-grab active:cursor-grabbing mb-4 px-1.5 py-1 font-bold leading-[1.1] tracking-tight ${device === 'mobile' ? 'text-[28px]' : 'text-3xl sm:text-5xl'} ${ringClass({ kind: 'headline' })}`}
                >
                  <RichText text={draft.headline || 'Headline'} />
                </h1>
                </div>
                )}

                {styleFor('tagline')?.hidden ? elRestore('tagline', 'tagline') : draft.tagline ? (
                  <div className="group/el relative">
                  {elBadge('tagline', 'tagline')}
                  <p
                    {...elementDragProps('tagline')}
                    {...inlineProps('tagline', { field: 'tagline' })}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectWithSize({ kind: 'tagline' }, e.currentTarget);
                    }}
                    title="Click to edit Tagline or drag into a container"
                    style={{ ...toReactStyle(styleFor('tagline')), ...(editingKey === 'tagline' ? { userSelect: 'text' as const, cursor: 'text' } : {}) }}
                    className={`select-none cursor-grab active:cursor-grabbing mb-7 px-1.5 py-1 text-[20px] text-[#525252] ${
                      (styleFor('tagline')?.align ?? styleFor('heroSection')?.align) === 'center'
                        ? 'mx-auto'
                        : (styleFor('tagline')?.align ?? styleFor('heroSection')?.align) === 'right'
                          ? 'ml-auto'
                          : ''
                    } ${ringClass({ kind: 'tagline' })}`}
                  >
                    <RichText text={draft.tagline} />
                  </p>
                  </div>
                ) : (
                  <p
                    {...elementDragProps('tagline')}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectWithSize({ kind: 'tagline' }, e.currentTarget);
                    }}
                    style={toReactStyle(styleFor('tagline'))}
                    className={`select-none cursor-grab active:cursor-grabbing mb-7 px-1.5 py-1 text-sm italic text-neutral-400 ${
                      (styleFor('tagline')?.align ?? styleFor('heroSection')?.align) === 'center'
                        ? 'mx-auto'
                        : (styleFor('tagline')?.align ?? styleFor('heroSection')?.align) === 'right'
                          ? 'ml-auto'
                          : ''
                    } ${ringClass({ kind: 'tagline' })}`}
                  >
                    + Click to add a tagline
                  </p>
                )}

                {hasCta && styleFor('cta')?.hidden && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      selectWithSize({ kind: 'cta' }, e.currentTarget);
                    }}
                    className="mb-2 rounded-[8px] border border-dashed border-neutral-300 px-4 py-2 text-[13px] italic text-neutral-400 hover:border-neutral-400"
                  >
                    + Add the button back
                  </button>
                )}
                {hasCta && !styleFor('cta')?.hidden && (
                  <div className="group/el relative" style={{ textAlign: styleFor('cta')?.align ?? styleFor('heroSection')?.align ?? (heroV === 'centered' ? 'center' : 'left') }}>
                    {elBadge('cta', 'button')}
                    <button
                      type="button"
                      {...elementDragProps('cta')}
                      onClick={(e) => {
                        e.stopPropagation();
                        selectWithSize({ kind: 'cta' }, e.currentTarget);
                      }}
                      title="Click to edit Button or drag into a container"
                      data-cbg={styleFor('cta')?.bgColor ? '1' : undefined}
                      data-cfg={styleFor('cta')?.color ? '1' : undefined}
                      className={`select-none cursor-grab active:cursor-grabbing inline-block rounded-[8px] px-6 py-3 text-[15px] font-semibold text-white transition ${
                        sameTarget(selectedTarget, { kind: 'cta' }) ? 'ring-4 ring-[#D8EC36]' : 'hover:opacity-90'
                      }`}
                      style={toReactStyle(styleFor('cta'), { backgroundColor: accent })}
                    >
                      {draft.ctaLabel || 'Get in touch'}
                    </button>
                  </div>
                )}

                {(heroV === 'split' || heroV === 'split-left') && !mediaSrc && (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectWithSize({ kind: 'media' }, e.currentTarget);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        selectWithSize({ kind: 'media' }, e.currentTarget);
                      }
                    }}
                    title="Click to upload or edit Hero Image"
                    style={{
                      ...toReactStyle(styleFor('media')),
                      ...toImageReactStyle(styleFor('media')),
                      ...(styleFor('media')?.imageWidthPx || styleFor('media')?.imageHeightPx ? { aspectRatio: 'auto' } : {}),
                    }}
                    className={`zf-hv-art cursor-pointer transition ${ringClass({ kind: 'media' })}`}
                  >
                    {[...(draft.siteTitle.trim() || ' ')][0]!.toUpperCase()}
                  </div>
                )}

                {mediaSrc && heroV !== 'minimal' && heroV !== 'image' && (
                  <div className="mt-7" style={{ textAlign: styleFor('media')?.align ?? (heroV === 'centered' ? 'center' : 'left') }}>
                    <div
                      {...elementDragProps('media')}
                      onClick={(e) => {
                        e.stopPropagation();
                        selectWithSize({ kind: 'media' }, e.currentTarget.querySelector('img'));
                      }}
                      title="Click to edit Hero Image or drag into a container"
                      style={toReactStyle(styleFor('media'))}
                      className={`select-none cursor-grab active:cursor-grabbing relative max-w-full rounded-[14px] ${typeof styleFor('media')?.imageWidthPx === 'number' || typeof styleFor('media')?.imageWidthPct === 'number' || typeof styleFor('media')?.boxWidthPx === 'number' ? 'inline-block' : 'block w-full'} ${ringClass({ kind: 'media' })}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={mediaSrc}
                        alt={draft.siteTitle}
                        style={toImageReactStyle(styleFor('media'))}
                        className="block max-h-[360px] w-full rounded-[14px] border border-[#e5e5e5] object-cover"
                      />
                      {sameTarget(selectedTarget, { kind: 'media' }) && onResizeImage && (
                        <>
                          <div
                            title="Drag right edge to resize/crop width"
                            onMouseDown={(e) =>
                              startImageDrag(
                                e,
                                'media',
                                e.currentTarget.parentElement?.querySelector('img') ?? null,
                                'x',
                              )
                            }
                            className="absolute right-0 top-1/2 h-10 w-2.5 -translate-y-1/2 translate-x-1/2 cursor-ew-resize rounded-full border border-neutral-800 bg-[#D8EC36] shadow"
                          />
                          <div
                            title="Drag bottom edge to resize/crop height"
                            onMouseDown={(e) =>
                              startImageDrag(
                                e,
                                'media',
                                e.currentTarget.parentElement?.querySelector('img') ?? null,
                                'y',
                              )
                            }
                            className="absolute bottom-0 left-1/2 h-2.5 w-10 -translate-x-1/2 translate-y-1/2 cursor-ns-resize rounded-full border border-neutral-800 bg-[#D8EC36] shadow"
                          />
                          <div
                            title="Drag corner to resize & crop"
                            onMouseDown={(e) =>
                              startImageDrag(
                                e,
                                'media',
                                e.currentTarget.parentElement?.querySelector('img') ?? null,
                                'both',
                              )
                            }
                            className="absolute bottom-0 right-0 h-4 w-4 translate-x-1/2 translate-y-1/2 cursor-nwse-resize rounded-full border-2 border-neutral-900 bg-[#D8EC36] shadow"
                          />
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
              {outerDeleteBadge({ kind: 'heroSection' }, 'Hero section')}
            </section>
            )}

            {!styleFor('descriptionSection')?.hidden && (
            <section
              data-zanchor="about"
              onClick={(e) => {
                e.stopPropagation();
                onSelectTarget({ kind: 'descriptionSection' });
              }}
              title="Click to edit outer Description section (background, color, padding)"
              style={toReactStyle(styleFor('descriptionSection'))}
              className={`relative group/outer border-t border-[#e5e5e5] py-10 transition ${sectionRingClass({ kind: 'descriptionSection' })} ${
                dropTargetIdx === 0 ? 'ring-2 ring-inset ring-[#D8EC36] bg-[#D8EC36]/5' : ''
              }`}
              onDragOver={(e) => {
                if (onDropWidget || dragFromIdxRef.current !== null) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = dragFromIdxRef.current !== null ? 'move' : 'copy';
                  setDropTargetIdx(0);
                }
              }}
              onDragLeave={() => setDropTargetIdx(null)}
              onDrop={(e) => {
                const from = dragFromIdxRef.current;
                if (from !== null) {
                  e.preventDefault();
                  e.stopPropagation();
                  dragFromIdxRef.current = null;
                  setDragFromIdx(null);
                  setDropActive(false);
                  setDropTargetIdx(null);
                  if (from !== 0) onReorderSections?.(from, 0);
                  return;
                }
                if (onDropWidget) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropActive(false);
                  setDropTargetIdx(null);
                  onDropWidget(0);
                }
              }}
            >
              <div className="mx-auto max-w-[960px] px-6">
              <div
                {...elementDragProps('description')}
                {...inlineProps('description', { field: 'description' })}
                onClick={(e) => {
                  e.stopPropagation();
                  selectWithSize({ kind: 'description' }, e.currentTarget);
                }}
                title="Click to edit Description or drag into a container"
                style={{ ...toReactStyle(styleFor('description')), ...(editingKey === 'description' ? { userSelect: 'text' as const, cursor: 'text' } : {}) }}
                className={`select-none cursor-grab active:cursor-grabbing p-1.5 text-[18px] leading-[1.6] text-[#525252] ${
                  styleFor('descriptionSection')?.align === 'center'
                    ? 'mx-auto'
                    : styleFor('descriptionSection')?.align === 'right'
                      ? 'ml-auto'
                      : ''
                } ${ringClass({ kind: 'description' })}`}
              >
                <RichText text={draft.description || 'Click to add a description...'} />
              </div>
              {outerDeleteBadge({ kind: 'descriptionSection' }, 'Description section')}
              </div>
            </section>
            )}

            {(() => {
              const groups: Array<Array<{ s: StarterPageSection; idx: number }>> = [[]];
              for (const entry of gridItems) {
                if ((entry.s.kind ?? 'card') === 'divider') {
                  if (groups[groups.length - 1]!.length > 0) groups.push([]);
                } else {
                  groups[groups.length - 1]!.push(entry);
                }
              }
              return groups
                .filter((g) => g.length > 0)
                .map((group, gIdx) => {
                  const styleKey = gIdx === 0 ? 'gridSection' : `gridSection-${gIdx}`;
                  const target: BuilderEditTarget = gIdx === 0 ? { kind: 'gridSection' } : { kind: 'gridSection', part: gIdx };
                  const bandSt = styleFor(styleKey);
                  const bandFg = bandSt?.bgColor && !bandSt.color && /^#[0-9a-fA-F]{6}$/.test(bandSt.bgColor.trim()) ? readableOn(bandSt.bgColor.trim()) : null;
                  return (
                    <section
                      key={styleKey}
                      data-zanchor={gIdx === 0 ? 'services' : undefined}
                      data-bandfg={bandFg ? '1' : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectTarget(target);
                      }}
                      title="Click to edit outer Content section (background, color, padding, margin)"
                      style={{ ...toReactStyle(styleFor(styleKey)), ...(bandFg ? ({ '--bandfg': bandFg } as React.CSSProperties) : {}) }}
                      onDragOver={(e) => {
                        if (onDropWidget || dragFromIdxRef.current !== null || dragElementRef.current !== null) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = dragFromIdxRef.current !== null ? 'move' : 'copy';
                        }
                      }}
                      onDrop={(e) => {
                        const endGridIdx = Math.max(0, group[group.length - 1]!.idx);
                        const dt = e.dataTransfer.getData('text/plain');
                        const elKind = dragElementRef.current ?? (dt.startsWith('element:') ? (dt.slice(8) as Parameters<NonNullable<typeof onDropElement>>[0]) : null);
                        if (elKind) {
                          e.preventDefault();
                          e.stopPropagation();
                          dragElementRef.current = null;
                          setDropActive(false);
                          setDropTargetIdx(null);
                          onDropElement?.(elKind, { insertIndex: endGridIdx + 1, placement: 'grid' });
                          return;
                        }
                        const from = dragFromIdxRef.current;
                        if (from !== null) {
                          e.preventDefault();
                          e.stopPropagation();
                          dragFromIdxRef.current = null;
                          setDragFromIdx(null);
                          setDropActive(false);
                          setDropTargetIdx(null);
                          onReorderSections?.(from, endGridIdx, 'grid');
                          return;
                        }
                        if (onDropWidget) {
                          e.preventDefault();
                          e.stopPropagation();
                          setDropActive(false);
                          setDropTargetIdx(null);
                          onDropWidget(endGridIdx + 1, 'grid');
                        }
                      }}
                      className={`relative group/outer border-t border-[#e5e5e5] py-12 ${sectionRingClass(target)}`}
                    >
                      {outerDeleteBadge(
                        target,
                        'Outer section',
                        group.map((g) => g.idx),
                      )}
                      <div
                        className={`mx-auto grid max-w-[960px] gap-4 px-6 ${(() => {
                          if (device === 'mobile') return 'grid-cols-1';
                          const FULL_KINDS = new Set(['heading', 'text', 'image', 'quote', 'accordion', 'gallery', 'stats', 'price_pills', 'reviews', 'booking_band', 'social_links', 'spacer', 'divider']);
                          const cardCount = group.filter(({ s, idx }) => {
                            const kind = s.kind ?? 'card';
                            const boxW = styleFor(`card-${idx}`)?.boxWidthPx;
                            return !FULL_KINDS.has(kind) && !(typeof boxW === 'number' && boxW > 460);
                          }).length;
                          if (cardCount === 1) return 'grid-cols-1';
                          if (cardCount === 2 && (draft.gridColumns ?? 2) >= 3) return 'grid-cols-1 sm:grid-cols-2';
                          return draft.gridColumns === 4
                            ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                            : draft.gridColumns === 3
                              ? 'grid-cols-1 sm:grid-cols-3'
                              : draft.gridColumns === 1
                                ? 'grid-cols-1'
                                : 'grid-cols-1 sm:grid-cols-2';
                        })()}`}
                      >
                        {group.map(({ s, idx }) =>
                          headedIdx.has(idx) ? (
                            <div key={`za-${idx}`} data-zanchor={starterSectionAnchor(idx)} className="contents">
                              {renderTopSection(s, [idx])}
                            </div>
                          ) : (
                            renderTopSection(s, [idx])
                          ),
                        )}
                      </div>
                    </section>
                  );
                });
            })()}

            {!styleFor('contactSection')?.hidden && (() => {
              const contactSectionSt = styleFor('contactSection');
              const contactSectionStyle = toReactStyle(contactSectionSt);
              return (
            <section
              data-zanchor="contact"
              onClick={(e) => {
                e.stopPropagation();
                onSelectTarget({ kind: 'contactSection' });
              }}
              title="Click to edit outer Contact section (background, color, padding)"
              style={contactSectionStyle}
              className={`relative group/outer border-t border-[#e5e5e5] py-10 ${sectionRingClass({ kind: 'contactSection' })} ${
                dropTargetIdx === draft.sections.length ? 'ring-2 ring-inset ring-[#D8EC36] bg-[#D8EC36]/5' : ''
              }`}
              onDragOver={(e) => {
                if (onDropWidget || dragFromIdxRef.current !== null) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = dragFromIdxRef.current !== null ? 'move' : 'copy';
                  setDropTargetIdx(draft.sections.length);
                }
              }}
              onDragLeave={() => setDropTargetIdx((cur) => (cur === draft.sections.length ? null : cur))}
              onDrop={(e) => {
                const from = dragFromIdxRef.current;
                if (from !== null) {
                  e.preventDefault();
                  e.stopPropagation();
                  dragFromIdxRef.current = null;
                  setDragFromIdx(null);
                  setDropActive(false);
                  setDropTargetIdx(null);
                  const endIdx = Math.max(0, draft.sections.length - 1);
                  onReorderSections?.(from, endIdx, 'after_contact');
                  return;
                }
                if (onDropWidget) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropActive(false);
                  setDropTargetIdx(null);
                  onDropWidget(draft.sections.length, 'after_contact');
                }
              }}
            >
              <div className="mx-auto max-w-[960px] px-6">
                <div
                  {...elementDragProps('contact')}
                  onClick={(e) => {
                    e.stopPropagation();
                    selectWithSize({ kind: 'contact' }, e.currentTarget);
                  }}
                  title="Click to edit Get in touch or drag into a container"
                  style={toReactStyle(styleFor('contact'))}
                  className={`select-none cursor-grab active:cursor-grabbing p-2 ${ringClass({ kind: 'contact' })}`}
                >
                  {/* The heading and the lines under it follow the block's own size, colour and weight, which their classes would otherwise override. */}
                  <h2 className="mb-2 text-2xl font-bold" style={{ fontSize: styleFor('contact')?.fontSizePx ? 'inherit' : undefined, color: styleFor('contact')?.color ? 'inherit' : undefined, fontWeight: styleFor('contact')?.bold === false ? 400 : undefined, ...toReactStyle(styleFor('contact-title')) }}>{draft.contactHeading || 'Get in touch'}</h2>
                  {starterHasContactPage(draft) && (
                    <>
                      <p className="mb-3 text-[15px]" style={{ fontSize: styleFor('contact')?.fontSizePx ? 'inherit' : undefined, color: styleFor('contact')?.color ? 'inherit' : undefined, ...toReactStyle(styleFor('contact-body')) }}>{draft.contactSummary || STARTER_CONTACT_SUMMARY}</p>
                      <span
                        role="link"
                        title="Opens the Contact page"
                        onClick={(e) => {
                          if (!onNavigatePage) return;
                          e.stopPropagation();
                          onNavigatePage('/contact');
                        }}
                        className="mb-3 inline-block cursor-pointer rounded-lg px-4 py-2 text-[14px] font-semibold"
                        style={{ backgroundColor: accent, color: draft.design ? resolveStarterDesign(draft.design).onA : '#fff' }}
                      >
                        {draft.contactButton || STARTER_CONTACT_BUTTON}
                      </span>
                    </>
                  )}
                  {draft.contactEmail ? (
                    <p className="text-[15px]" style={{ fontSize: styleFor('contact')?.fontSizePx ? 'inherit' : undefined, color: styleFor('contact')?.color ? 'inherit' : undefined, ...toReactStyle(styleFor('contact-body')) }}>
                      Email us at{' '}
                      <span className="font-semibold underline" style={{ color: accent }}>
                        {draft.contactEmail}
                      </span>
                    </p>
                  ) : (
                    !starterHasContactPage(draft) && <p className="text-[15px] text-[#525252]" style={{ fontSize: styleFor('contact')?.fontSizePx ? 'inherit' : undefined, color: styleFor('contact')?.color ? 'inherit' : undefined, ...toReactStyle(styleFor('contact-body')) }}>Contact details will be added soon. (Click to add email)</p>
                  )}
                  {draft.contactForm && !starterHasContactPage(draft) && (
                    <div
                      className={
                        (styleFor('contact')?.align ?? contactSectionSt?.align) === 'center'
                          ? 'mx-auto max-w-[520px] [&>form]:mx-auto [&_button]:mx-auto'
                          : (styleFor('contact')?.align ?? contactSectionSt?.align) === 'right'
                            ? 'ml-auto max-w-[520px] [&>form]:ml-auto [&_button]:ml-auto'
                            : undefined
                      }
                    >
                      <ContactFormPreview accent={accent} />
                    </div>
                  )}
                </div>
              </div>
              {afterContactItems.length > 0 && (
                <div
                  className={`mx-auto mt-4 grid max-w-[960px] gap-4 px-6 ${
                    device === 'mobile' ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
                  }`}
                >
                  {afterContactItems.map(({ s, idx }) => renderTopSection(s, [idx]))}
                </div>
              )}
              {outerDeleteBadge({ kind: 'contactSection' }, 'Contact section')}
            </section>
              );
            })()}
          </main>

          {!styleFor('footerSection')?.hidden && (
          <footer
            onClick={(e) => {
              e.stopPropagation();
              onSelectTarget({ kind: 'footerSection' });
            }}
            title="Click to edit Footer & Social Links"
            style={{
              ...(chrome?.footer.layout === 'dark'
                ? ({
                    '--zf-bg': starterDarkFooterColours(draft.design).bg,
                    '--zf-fg': starterDarkFooterColours(draft.design).fg,
                    '--zf-mut': starterDarkFooterColours(draft.design).mut,
                    '--zf-line': starterDarkFooterColours(draft.design).line,
                  } as unknown as React.CSSProperties)
                : {}),
              ...toReactStyle(styleFor('footerSection')),
            }}
            className={`relative group/outer ${chrome?.footer.layout === 'dark' ? 'zf-fdark ' : ''}border-t border-[#e5e5e5] py-6 text-[14px] text-[#525252] transition ${sectionRingClass({ kind: 'footerSection' })} ${
              dropTargetIdx === draft.sections.length ? 'ring-2 ring-inset ring-[#D8EC36] bg-[#D8EC36]/5' : ''
            }`}
            onDragOver={(e) => {
              if (onDropWidget || dragFromIdxRef.current !== null) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = dragFromIdxRef.current !== null ? 'move' : 'copy';
                setDropTargetIdx(draft.sections.length);
              }
            }}
            onDragLeave={() => setDropTargetIdx((cur) => (cur === draft.sections.length ? null : cur))}
            onDrop={(e) => {
              const from = dragFromIdxRef.current;
              if (from !== null) {
                e.preventDefault();
                e.stopPropagation();
                dragFromIdxRef.current = null;
                setDragFromIdx(null);
                setDropActive(false);
                setDropTargetIdx(null);
                const endIdx = Math.max(0, draft.sections.length - 1);
                onReorderSections?.(from, endIdx, 'after_contact');
                return;
              }
              if (onDropWidget) {
                e.preventDefault();
                e.stopPropagation();
                setDropActive(false);
                setDropTargetIdx(null);
                onDropWidget(draft.sections.length, 'after_contact');
              }
            }}
          >
            {chrome && chrome.footer.layout !== 'simple' ? (
              <div className={`mx-auto max-w-[960px] ${device === 'mobile' ? 'px-4' : 'px-6'}`}>
                <div className={device === 'mobile' ? 'flex flex-col gap-5' : 'flex flex-wrap gap-7 [&>*]:min-w-[170px] [&>*]:flex-1'}>
                  {!chrome.footer.hideBrand && (
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      selectWithSize({ kind: 'footerSection', part: 'brand' }, e.currentTarget);
                    }}
                    title="Click to edit Brand & About line"
                    style={toReactStyle(styleFor('footer-brand'))}
                    className={`cursor-pointer rounded p-1 -m-1 transition hover:ring-1 hover:ring-[#D8EC36] ${
                      selectedTarget?.kind === 'footerSection' && selectedTarget.part === 'brand' ? 'ring-2 ring-[#D8EC36]' : ''
                    }`}
                  >
                    <strong className={`mb-2 block text-[18px] ${(styleFor('footer-brand')?.color || styleFor('footerSection')?.color) ? 'text-inherit' : 'text-[#171717]'}`}>
                      {chrome.footer.logo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={chrome.footer.logo.src}
                          alt={chrome.footer.logo.alt}
                          style={{ height: chrome.footer.logo.height, width: 'auto', maxWidth: 240 }}
                          className={`block object-contain ${
                            (styleFor('footer-brand')?.align ?? styleFor('footerSection')?.align) === 'center'
                              ? 'mx-auto'
                              : (styleFor('footer-brand')?.align ?? styleFor('footerSection')?.align) === 'right'
                                ? 'ml-auto'
                                : ''
                          }`}
                        />
                      ) : (
                        chrome.footer.name
                      )}
                    </strong>
                    {chrome.footer.about && <p className="m-0 leading-relaxed">{chrome.footer.about}</p>}
                  </div>
                  )}
                  {chrome.footer.links.length > 0 && (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        selectWithSize({ kind: 'footerSection', part: 'explore' }, e.currentTarget);
                      }}
                      title="Click to edit Explore links"
                      style={toReactStyle(styleFor('footer-explore'))}
                      className={`cursor-pointer rounded p-1 -m-1 transition hover:ring-1 hover:ring-[#D8EC36] ${
                        selectedTarget?.kind === 'footerSection' && selectedTarget.part === 'explore' ? 'ring-2 ring-[#D8EC36]' : ''
                      }`}
                    >
                      <h4 className={`mb-2.5 text-[13px] font-semibold uppercase tracking-wider ${(styleFor('footer-explore')?.color || styleFor('footerSection')?.color) ? 'text-inherit' : 'text-[#171717]'}`}>
                        {chrome.footer.exploreTitle}
                      </h4>
                      <ul className="m-0 grid list-none gap-1.5 p-0">
                        {chrome.footer.links.map((l, i) => (
                          <li key={`${l.href}-${i}`}>{l.label}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {chrome.footer.contact.length > 0 && (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        selectWithSize({ kind: 'footerSection', part: 'contact' }, e.currentTarget);
                      }}
                      title="Click to edit Contact details"
                      style={toReactStyle(styleFor('footer-contact'))}
                      className={`cursor-pointer rounded p-1 -m-1 transition hover:ring-1 hover:ring-[#D8EC36] ${
                        selectedTarget?.kind === 'footerSection' && selectedTarget.part === 'contact' ? 'ring-2 ring-[#D8EC36]' : ''
                      }`}
                    >
                      <h4 className={`mb-2.5 text-[13px] font-semibold uppercase tracking-wider ${(styleFor('footer-contact')?.color || styleFor('footerSection')?.color) ? 'text-inherit' : 'text-[#171717]'}`}>
                        {chrome.footer.contactTitle}
                      </h4>
                      <ul className="m-0 grid list-none gap-1.5 p-0">
                        {chrome.footer.contact.map((r) => (
                          <li key={r.kind}>{r.value}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {chrome.footer.location && (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        selectWithSize({ kind: 'footerSection', part: 'location' }, e.currentTarget);
                      }}
                      title="Click to edit the location"
                      style={toReactStyle(styleFor('footer-location'))}
                      className={`cursor-pointer rounded p-1 -m-1 transition hover:ring-1 hover:ring-[#D8EC36] ${
                        selectedTarget?.kind === 'footerSection' && selectedTarget.part === 'location' ? 'ring-2 ring-[#D8EC36]' : ''
                      }`}
                    >
                      <h4 className="mb-2.5 text-[13px] font-semibold uppercase tracking-wider">{chrome.footer.location.title}</h4>
                      <p className="m-0 mb-1 underline">{chrome.footer.location.address}</p>
                      <p className="m-0 underline">Get directions</p>
                    </div>
                  )}
                  {(chrome.footer.social.length > 0 || draft.chrome?.footer.social) && (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        selectWithSize({ kind: 'footerSection', part: 'follow' }, e.currentTarget);
                      }}
                      title="Click to edit Social links"
                      style={toReactStyle(styleFor('footer-follow'))}
                      className={`cursor-pointer rounded p-1 -m-1 transition hover:ring-1 hover:ring-[#D8EC36] ${
                        selectedTarget?.kind === 'footerSection' && selectedTarget.part === 'follow' ? 'ring-2 ring-[#D8EC36]' : ''
                      }`}
                    >
                      <h4 className={`mb-2.5 text-[13px] font-semibold uppercase tracking-wider ${(styleFor('footer-follow')?.color || styleFor('footerSection')?.color) ? 'text-inherit' : 'text-[#171717]'}`}>
                        {chrome.footer.followTitle}
                      </h4>
                      <ul
                        className={`m-0 flex list-none flex-wrap gap-2.5 p-0 ${
                          (styleFor('footer-follow')?.align ?? styleFor('footerSection')?.align) === 'center'
                            ? 'justify-center'
                            : (styleFor('footer-follow')?.align ?? styleFor('footerSection')?.align) === 'right'
                              ? 'justify-end'
                              : ''
                        }`}
                      >
                        {(chrome.footer.social.length > 0
                          ? chrome.footer.social
                          : (['instagram', 'facebook', 'linkedin', 'x'] as const).map((platform) => ({ platform, url: '' }))
                        ).map((x) => (
                          <li key={x.platform}>
                            <span
                              title={x.platform}
                              className={`inline-flex h-9 w-9 items-center justify-center rounded-full border border-current/30 ${x.url ? '' : 'opacity-40'}`}
                            >
                              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-label={x.platform}>
                                {SOCIAL_SVG_NODES[x.platform]}
                              </svg>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    selectWithSize({ kind: 'footerSection', part: 'copyright' }, e.currentTarget);
                  }}
                  title="Click to edit Copyright / bottom line"
                  style={toReactStyle(styleFor('footer-copyright'))}
                  className={`zf-fbase mt-7 cursor-pointer rounded border-t border-[#e5e5e5] pt-4 px-1 -mx-1 transition hover:ring-1 hover:ring-[#D8EC36] ${
                    selectedTarget?.kind === 'footerSection' && selectedTarget.part === 'copyright' ? 'ring-2 ring-[#D8EC36]' : ''
                  }`}
                >
                  {chrome.footer.copyright ? (
                    chrome.footer.copyright
                  ) : (
                    <>
                      &copy; {new Date().getFullYear()} {draft.siteTitle} &middot; {domainName ?? ''} &middot; Built with Zoiko Domains
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div
                onClick={(e) => {
                  e.stopPropagation();
                  selectWithSize({ kind: 'footerSection', part: 'copyright' }, e.currentTarget);
                }}
                title="Click to edit Copyright / bottom line"
                className="mx-auto max-w-[960px] cursor-pointer rounded px-6 py-1 transition hover:ring-1 hover:ring-[#D8EC36]"
              >
                {chrome?.footer.copyright ? (
                  chrome.footer.copyright
                ) : (
                  <>
                    &copy; {new Date().getFullYear()} {draft.siteTitle} &middot; {domainName ?? ''} &middot; Built with Zoiko Domains
                  </>
                )}
              </div>
            )}
            {outerDeleteBadge({ kind: 'footerSection' }, 'Footer section')}
          </footer>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`flex flex-1 min-h-0 justify-center overflow-hidden rounded-xl border border-neutral-200 bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 ${
        device === 'mobile' || frameWidth ? 'p-4 sm:p-6' : 'p-0'
      }`}
    >
      <iframe
        title="Website preview"
        sandbox=""
        srcDoc={html}
        referrerPolicy="no-referrer"
        loading="lazy"
        className={`h-[560px] lg:h-full bg-white ${
          device === 'mobile' || frameWidth ? 'rounded-2xl border border-neutral-300 shadow-lg dark:border-neutral-700' : 'w-full border-0'
        }`}
        style={{ width: device === 'mobile' ? 390 : frameWidth ?? '100%', maxWidth: '100%' }}
      />
    </div>
  );
}
