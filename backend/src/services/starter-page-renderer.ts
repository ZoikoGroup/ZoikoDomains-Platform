import {
  isSafeStarterBgColor,
  isSafeStarterLink,
  STARTER_ANIMATIONS,
  STARTER_LOOPING_ANIMATIONS,
  isSafeStarterMediaDataUrl,
  parseSocialLinks,
  STARTER_SOCIAL_EXTRA_ICONS,
  parseStarterPills,
  parseStarterReviews,
  parseStarterStats,
  readableOn,
  resolveStarterDesign,
  starterDarkFooterColours,
  parseColoredText,
  stripColorMarks,
  STARTER_ANCHORS,
  STARTER_CONTACT_BUTTON,
  STARTER_CONTACT_SUMMARY,
  starterHasContactPage,
  starterHeadedSections,
  starterSectionAnchor,
  StarterDesignSchema,
  starterChromeModel,
  starterFontFaceCss,
  type StarterBlockStyle,
  type StarterPageContent,
  type StarterSocialPlatform,
  layoutVariantCss,
} from '@zoiko/shared';
import { CONTACT_FORM_PATH, CONTACT_FORM_TOKEN_PLACEHOLDER, CONTACT_LIMITS } from './site-contact-form.js';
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
const SOCIAL_SVG: Record<StarterSocialPlatform, string> = {
  ...STARTER_SOCIAL_EXTRA_ICONS,
  instagram: '<rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1"/>',
  email: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 7L2 7"/>',
  facebook: '<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>',
  linkedin: '<path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/>',
  x: '<path d="M4 4l16 16M20 4L4 20"/>',
  youtube: '<rect x="2" y="5" width="20" height="14" rx="4"/><polygon points="10,9 16,12 10,15" fill="currentColor" stroke="none"/>',
  whatsapp: '<path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 20l1-5.2A8.5 8.5 0 1 1 21 11.5z"/>',
  github: '<path d="M9 19c-4.5 1.5-4.5-2.5-6-3m12 6v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V22"/>',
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

const FONT_STACKS: Record<string, string> = {
  sans: 'system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
  inter: '"Inter","Segoe UI",Roboto,Helvetica,Arial,sans-serif',
  poppins: '"Poppins","Segoe UI",Roboto,sans-serif',
  montserrat: '"Montserrat","Segoe UI",Arial,sans-serif',
  lato: '"Lato","Segoe UI",Arial,sans-serif',
  opensans: '"Open Sans","Segoe UI",Arial,sans-serif',
  raleway: '"Raleway","Segoe UI",sans-serif',
  geometric: '"Century Gothic","Avenir Next","Futura",sans-serif',
  humanist: '"Gill Sans","Optima","Segoe UI",sans-serif',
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
  calibri: 'Calibri,Carlito,"Segoe UI",Lato,sans-serif',
  arial: 'Arial,"Helvetica Neue",Helvetica,sans-serif',
  verdana: 'Verdana,Geneva,"Segoe UI",sans-serif',
  lucida: '"Lucida Sans","Lucida Grande","Lucida Sans Unicode",Verdana,sans-serif',
  tahoma: 'Tahoma,"Segoe UI",Geneva,sans-serif',
};

const ANIM_TARGETS = '.hero h1,.hero p.tag,.hero .btn,.hero-media,.about,.card,.blk-container,.blk-quote,.blk-acc,.blk-gal,.blk-text,.blk-img,.blk-head,.blk-soc,#contact .wrap';
/** Blocks below the top section: these play as they scroll into view, the top ones play when the page opens. */
const ANIM_TARGETS_BELOW = '.about,.card,.blk-container,.blk-quote,.blk-acc,.blk-gal,.blk-text,.blk-img,.blk-head,.blk-soc,#contact .wrap';
const ANIM_KEYFRAMES: Record<string, string> = {
  fade: 'from{opacity:0}to{opacity:1}',
  'slide-up': 'from{opacity:0;transform:translateY(28px)}to{opacity:1;transform:none}',
  'slide-left': 'from{opacity:0;transform:translateX(-36px)}to{opacity:1;transform:none}',
  'slide-right': 'from{opacity:0;transform:translateX(36px)}to{opacity:1;transform:none}',
  zoom: 'from{opacity:0;transform:scale(.92)}to{opacity:1;transform:none}',
  'slide-down': 'from{opacity:0;transform:translateY(-28px)}to{opacity:1;transform:none}',
  'zoom-out': 'from{opacity:0;transform:scale(1.12)}to{opacity:1;transform:none}',
  flip: 'from{opacity:0;transform:perspective(600px) rotateX(-60deg)}to{opacity:1;transform:none}',
  rotate: 'from{opacity:0;transform:rotate(-8deg) scale(.95)}to{opacity:1;transform:none}',
  pulse: '0%,100%{transform:scale(1)}50%{transform:scale(1.05)}',
  float: '0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}',
  bounce: '0%,100%{transform:translateY(0)}40%{transform:translateY(-14px)}60%{transform:translateY(-6px)}',
  'fade-pulse': '0%,100%{opacity:1}50%{opacity:.35}',
};
/** Styles for entrance animations. Pure CSS: published pages run no scripts. */
const ANIMATION_CSS = (() => {
  const names = Object.keys(ANIM_KEYFRAMES);
  const frames = names.map((n) => `@keyframes sb-${n}{${ANIM_KEYFRAMES[n]}}`).join('');
  const run = (n: string) => (STARTER_LOOPING_ANIMATIONS.includes(n) ? `sb-${n} 2.6s ease-in-out infinite` : `sb-${n} .8s ease both`);
  const page = names.map((n) => `body[data-pa="${n}"] :is(${ANIM_TARGETS}):not([data-anim]){animation:${run(n)}}`).join('');
  const block = names.map((n) => `[data-anim="${n}"]{animation:${run(n)}}`).join('');
  const entrance = names.filter((n) => !STARTER_LOOPING_ANIMATIONS.includes(n));
  const reveal = `@supports (animation-timeline:view()){${entrance.map((n) => `body[data-pa="${n}"] :is(${ANIM_TARGETS_BELOW}):not([data-anim]),[data-anim="${n}"]:not(.hero *)`).join(',')}{animation-timeline:view();animation-range:entry 0% cover 30%}}`;
  return `${frames}${page}${block}[data-anim="none"]{animation:none}${reveal}@media (prefers-reduced-motion:reduce){body[data-pa] *,[data-anim]{animation:none!important}}`;
})();

function styleParts(st?: StarterBlockStyle): string[] {
  if (!st) return [];
  const parts: string[] = [];
  if (typeof st.fontSizePx === 'number' && st.fontSizePx >= 12 && st.fontSizePx <= 72) parts.push(`font-size:${st.fontSizePx}px`);
  if (st.fontFamily && FONT_STACKS[st.fontFamily]) parts.push(`font-family:${FONT_STACKS[st.fontFamily]}`);
  if (st.bold === true) parts.push('font-weight:700');
  if (st.bold === false) parts.push('font-weight:400');
  if (st.italic) parts.push('font-style:italic');
  if (st.underline) parts.push('text-decoration:underline');
  if (st.align === 'left' || st.align === 'center' || st.align === 'right') parts.push(`text-align:${st.align}`);
  if (typeof st.paddingPx === 'number' && st.paddingPx >= 0 && st.paddingPx <= 64) parts.push(`padding:${st.paddingPx}px`);
  if (typeof st.paddingTopPx === 'number' && st.paddingTopPx >= 0 && st.paddingTopPx <= 500) parts.push(`padding-top:${st.paddingTopPx}px`);
  if (typeof st.paddingRightPx === 'number' && st.paddingRightPx >= 0 && st.paddingRightPx <= 500) parts.push(`padding-right:${st.paddingRightPx}px`);
  if (typeof st.paddingBottomPx === 'number' && st.paddingBottomPx >= 0 && st.paddingBottomPx <= 500) parts.push(`padding-bottom:${st.paddingBottomPx}px`);
  if (typeof st.paddingLeftPx === 'number' && st.paddingLeftPx >= 0 && st.paddingLeftPx <= 500) parts.push(`padding-left:${st.paddingLeftPx}px`);
  if (typeof st.marginTopPx === 'number' && st.marginTopPx >= 0 && st.marginTopPx <= 500) parts.push(`margin-top:${st.marginTopPx}px`);
  if (typeof st.marginRightPx === 'number' && st.marginRightPx >= 0 && st.marginRightPx <= 500) parts.push(`margin-right:${st.marginRightPx}px`);
  if (typeof st.marginBottomPx === 'number' && st.marginBottomPx >= 0 && st.marginBottomPx <= 500) parts.push(`margin-bottom:${st.marginBottomPx}px`);
  if (typeof st.marginLeftPx === 'number' && st.marginLeftPx >= 0 && st.marginLeftPx <= 500) parts.push(`margin-left:${st.marginLeftPx}px`);
  if (st.color && /^#[0-9a-fA-F]{6}$/.test(st.color)) parts.push(`color:${st.color}`);
  if (st.bgColor && isSafeStarterBgColor(st.bgColor)) {
    if (st.bgColor.trim().toLowerCase().startsWith('linear-gradient(')) parts.push(`background-image:${st.bgColor}`);
    else parts.push(`background-color:${st.bgColor}`);
  }
  if (st.bgImageDataUrl && isSafeStarterMediaDataUrl(st.bgImageDataUrl)) parts.push(`background-image:url('${st.bgImageDataUrl}');background-size:cover;background-position:center`);
  if (typeof st.borderRadiusPx === 'number' && st.borderRadiusPx >= 0 && st.borderRadiusPx <= 500) parts.push(`border-radius:${st.borderRadiusPx}px`);
  if (typeof st.boxWidthPx === 'number' && st.boxWidthPx >= 120 && st.boxWidthPx <= 960) {
    parts.push(`width:${st.boxWidthPx}px;max-width:100%;flex:0 0 auto${st.boxWidthPx > 460 ? ';grid-column:1 / -1' : ''}`);
    if (st.marginLeftPx === undefined && st.marginRightPx === undefined) {
      if (st.align === 'center') parts.push('margin-left:auto;margin-right:auto');
      else if (st.align === 'right') parts.push('margin-left:auto;margin-right:0');
    }
  }
  if (typeof st.boxHeightPx === 'number' && st.boxHeightPx >= 24 && st.boxHeightPx <= 1200) parts.push(`height:${st.boxHeightPx}px;overflow:auto`);
  return parts;
}

/** The header and the footer (and their parts) never animate. */
const noAnimation = (key?: string) => key === 'headerSection' || key === 'footerSection' || key === 'siteTitle' || Boolean(key?.startsWith('footer-'));

function styleAttr(st?: StarterBlockStyle, sbKey?: string): string {
  const parts = styleParts(st);
  const sb = (sbKey ? ` data-sb="${esc(sbKey)}"` : '') + (!noAnimation(sbKey) && st?.animation && (STARTER_ANIMATIONS as readonly string[]).includes(st.animation) ? ` data-anim="${st.animation}"` : '');
  return parts.length ? `${sb} style="${parts.join(';')}"` : sb;
}

function imageStyleAttr(st?: StarterBlockStyle): string {
  if (!st) return '';
  const parts: string[] = [];
  if (typeof st.imageWidthPx === 'number' && st.imageWidthPx >= 40 && st.imageWidthPx <= 960) parts.push(`width:${st.imageWidthPx}px;max-width:100%`);
  else if (typeof st.imageWidthPct === 'number' && st.imageWidthPct >= 20 && st.imageWidthPct <= 100) parts.push(`width:${st.imageWidthPct}%`);
  if (typeof st.imageHeightPx === 'number' && st.imageHeightPx >= 40 && st.imageHeightPx <= 800) parts.push(`max-height:${st.imageHeightPx}px;height:${st.imageHeightPx}px`);
  if (st.imageFit === 'cover' || st.imageFit === 'contain') parts.push(`object-fit:${st.imageFit}`);
  if (typeof st.borderRadiusPx === 'number' && st.borderRadiusPx >= 0 && st.borderRadiusPx <= 500) parts.push(`border-radius:${st.borderRadiusPx}px`);
  if (st.shadow) parts.push('box-shadow:0 14px 30px rgba(0,0,0,0.14)');
  if (st.align === 'center') parts.push('margin-left:auto;margin-right:auto');
  if (st.align === 'right') parts.push('margin-left:auto;margin-right:0');
  return parts.length ? ` style="${parts.join(';')}"` : '';
}

/** Where a published page loads its fonts from: the site's own address, so no outside website is contacted. */
export const STARTER_FONT_PUBLIC_PATH = '/_zf/f/';

/** A font address we are willing to write into a page: a path, a web address or an embedded woff2. Nothing that could break out of CSS. */
const SAFE_FONT_URL = /^(?:\/|https?:\/\/|data:font\/woff2;base64,)[A-Za-z0-9._~:/?#%@!$&*+,;=-]*$/;

/**
 * The CSS for a page that has a `design`: the fonts it uses, its colours, and the corner radius. Empty for a page
 * without one, so those pages render exactly as before. It goes after the base CSS and overrides it.
 */
function designCss(design: unknown, fontUrl: (file: string) => string): string {
  const parsed = StarterDesignSchema.safeParse(design);
  if (!parsed.success) return '';
  const t = resolveStarterDesign(parsed.data);
  let urlsOk = true;
  const faces = starterFontFaceCss([t.headingFont, t.bodyFont], (file) => {
    const url = fontUrl(file);
    if (!SAFE_FONT_URL.test(url)) urlsOk = false;
    return url;
  });
  return [
    urlsOk ? faces : '',
    `:root{--a:${t.a};--bg:${t.bg};--fg:${t.fg};--mut:${t.mut};--card:${t.card};--line:${t.line};--a2:${t.a2};--hl:${t.hl};--on-a:${t.onA};--on-a2:${readableOn(t.a2)};--on-hl:${readableOn(t.hl)};--link:${t.link};--r:${t.radiusPx}px;--hf:${t.headingStack};--bf:${t.bodyStack};color-scheme:${t.scheme}}`,
    'body{font-family:var(--bf)}',
    'h1,h2,h3,header .wrap{font-family:var(--hf)}',
    '.btn{color:var(--on-a);border-radius:var(--r)}',
    '.card,.blk-container,.blk-quote,.blk-acc{border-radius:var(--r)}',
    '.hero-media img,.blk-img img,.card-pic,.gal-item img{border-radius:calc(var(--r) * .7)}',
    '.cf input,.cf textarea{background:var(--card);border-radius:calc(var(--r) * .6)}',
    '.mail,.price-tag,.pt-dot,.soc-btn:hover{color:var(--link)}',
    '.blk-band.band-secondary{background:var(--a2);color:var(--on-a2)}.blk-band.band-secondary .btn{background:var(--on-a2);color:var(--a2)}',
    '.blk-band.band-highlight{background:var(--hl);color:var(--on-hl)}.blk-band.band-highlight .btn{background:var(--on-hl);color:var(--hl)}',
  ].join('\n');
}

const CHROME_CSS = [
  '.zh-in{display:flex;align-items:center;gap:20px;flex-wrap:wrap}',
  '.zh-brand{color:inherit;text-decoration:none;margin-right:auto}.zh-logo{display:block;width:auto;max-width:240px;object-fit:contain}.zf-logo{display:block;width:auto;max-width:240px;object-fit:contain;margin-bottom:10px}',
  '.zh-nav{display:flex;gap:20px;flex-wrap:wrap;font-weight:500;font-size:15px}',
  '.zh-nav a{color:var(--mut);text-decoration:none}.zh-nav a:hover{color:var(--fg)}',
  '.zh-cta{padding:9px 18px;font-size:14px}',
  '.zh-sticky{position:sticky;top:0;z-index:20;background:var(--bg)}',
  '.zh-sticky~main [id]{scroll-margin-top:76px}',
  '.zh-center .zh-in{justify-content:center}.zh-center .zh-brand{margin-right:0}',
  '.zh-stacked .zh-in{flex-direction:column;gap:8px;padding:12px 24px}.zh-stacked .zh-brand{margin:0}',
  '.nav-t,.nav-b{display:none}.nav-x{display:none}.nav-t:checked+.nav-b .nav-h{display:none}.nav-t:checked+.nav-b .nav-x{display:block}.nav-h,.nav-x{display:block}',
  '.zf-cols{padding:40px 0 20px;background:var(--card)}',
  '.zf-grid{display:flex;flex-wrap:wrap;gap:28px}',
  '.zf-grid>div{flex:1 1 170px;min-width:170px}',
  '.zf-grid h4{margin:0 0 10px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--fg)}',
  '.zf-name{display:block;font-size:18px;color:var(--fg);margin-bottom:8px}',
  '.zf-grid p{margin:0;line-height:1.55}',
  '.zf-grid ul{list-style:none;margin:0;padding:0;display:grid;gap:7px}',
  '.zf-grid a{text-decoration:none}.zf-grid a:hover{text-decoration:underline}',
  '.zf-base{border-top:1px solid var(--line);margin-top:28px;padding-top:16px}',
  '.zf-dark{background:var(--zf-bg);color:var(--zf-mut);border-top:0}.zf-dark .zf-name,.zf-dark h4{color:var(--zf-fg)}.zf-dark .zf-base{border-top-color:var(--zf-line)}.zf-dark .mail{color:var(--zf-fg)}.zf-dark .soc-btn{background:transparent;border-color:var(--zf-line);color:var(--zf-fg)}.zf-dark .soc-btn:hover{color:var(--zf-fg);border-color:var(--zf-fg)}',
  '@media (max-width:640px){.nav-b{display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:8px;padding:7px;cursor:pointer;color:var(--fg)}.nav-t:not(:checked)+.nav-b .nav-x{display:none}.zh-in{gap:10px;padding-top:8px;padding-bottom:8px}.zh-cta{padding:7px 12px;font-size:13px}.zh-nav{display:none;width:100%;flex-direction:column;gap:12px;order:5;padding:6px 0 12px}.nav-t:checked~.zh-nav{display:flex}.zh:not(.zh-sticky){position:relative}.zh:has(.nav-t:checked){position:sticky;top:0;z-index:40;background:var(--bg)}.nav-t:checked~.zh-nav{position:absolute;left:0;right:0;top:100%;width:auto;order:0;padding:12px 16px 16px;background:var(--bg);border-bottom:1px solid var(--line);box-shadow:0 14px 24px -14px rgba(0,0,0,.35)}.zh-stacked .zh-in{align-items:center}}',
].join('\n');

const hasBand = (list: StarterPageContent['sections']): boolean => list.some((x) => x.kind === 'booking_band' || (x.children ? hasBand(x.children) : false));

const usesRichBlocks = (list: StarterPageContent['sections']): boolean =>
  list.some((x) => x.kind === 'stats' || x.kind === 'price_pills' || x.kind === 'reviews' || Boolean(x.badge) || (x.children ? usesRichBlocks(x.children) : false));

/** Extra polish for designed pages: a larger tagline and heading scale, more room between bands, buttons with a soft glow. */
const POLISH_CSS = [
  '.hero h1{font-size:clamp(34px,6vw,60px);font-weight:800}.hero p.tag{font-size:22px}',
  '.about{font-size:21px;line-height:1.65}.hero-centered+section>.about{text-align:center}',
  '.grid{padding-bottom:72px}',
  '.blk-stats h3,.blk-pills h3,.blk-reviews h3{font-size:clamp(24px,2.6vw,32px);font-weight:800}',
  '.btn{box-shadow:0 10px 24px -10px color-mix(in srgb,var(--a) 75%,transparent);transition:transform .15s ease,box-shadow .15s ease}.btn:hover{transform:translateY(-2px)}',
].join('\n');
/** Exactly four blocks in a band sit in one row (two by two on tablets) instead of leaving one alone on a second row. */
const FOUR = '.grid:not(:has(>.blk-head)):has(>:nth-child(4):last-child),.grid:has(>.blk-head:first-child+.card+.card+.card+.card:last-child)';
const TWO = '.grid:has(>.blk-head:first-child+.card+.card:last-child),.grid:not(:has(>.blk-head)):has(>.card:first-child+.card:last-child)';
const TWO_UP_CSS = `\n${TWO}{grid-template-columns:repeat(2,minmax(0,1fr))}@media (max-width:640px){${TWO}{grid-template-columns:minmax(0,1fr)}}`;
/** A band with a single card gives it the full width instead of a lone third. */
const ONE = '.grid:has(>.blk-head:first-child+.card:last-child),.grid:not(:has(>.blk-head)):has(>.card:first-child:last-child)';
const ONE_UP_CSS = `\n${ONE}{grid-template-columns:minmax(0,1fr)}`;
const FOUR_UP_CSS = `\n${FOUR}{grid-template-columns:repeat(4,minmax(0,1fr))}@media (max-width:900px){${FOUR}{grid-template-columns:repeat(2,minmax(0,1fr))}}@media (max-width:640px){${FOUR}{grid-template-columns:minmax(0,1fr)}}`;

const RICH_CSS = [
  '.card{position:relative}.badge{position:absolute;top:14px;right:14px;font-size:12px;font-weight:700;letter-spacing:.02em;padding:3px 10px;border-radius:9999px;background:var(--a);color:var(--on-a,#fff)}',
  '.blk-stats h3,.blk-pills h3,.blk-reviews h3{margin:0 0 14px;font-size:20px}',
  '.stat-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:14px}',
  '.stat{background:var(--card);border:1px solid var(--line);border-radius:var(--r,12px);padding:20px 16px;text-align:center}',
  '.stat-v{font-size:38px;font-weight:800;line-height:1.1;color:var(--link,var(--a))}.stat-l{margin-top:6px;font-size:14px;color:var(--mut)}',
  '.pill-list{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px}',
  '.pill{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:9999px;padding:12px 20px}',
  '.pill-p{font-weight:800;color:var(--link,var(--a))}',
  '.pill-rec{border-color:var(--a);box-shadow:0 0 0 1px var(--a)}.pill-flag{flex-basis:100%;order:3;font-style:normal;font-size:12px;font-weight:700;color:var(--link,var(--a));margin-top:-2px}',
  '.rev-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px}',
  '.rev{margin:0;background:var(--card);border:1px solid var(--line);border-radius:var(--r,12px);padding:20px;display:flex;flex-direction:column;gap:10px}',
  '.rev-stars{color:var(--a);letter-spacing:2px;font-size:16px}.rev blockquote{margin:0;font-size:16px;line-height:1.5}.rev figcaption{margin-top:auto;font-size:14px;font-weight:600;color:var(--mut)}',
].join('\n');

const usesGalleryOptions = (list: StarterPageContent['sections']): boolean =>
  list.some((x) => (x.kind === 'gallery' && (x.galleryLayout === 'feature' || x.galleryZoom === true)) || (x.children ? usesGalleryOptions(x.children) : false));

const GALLERY_CSS = [
  '.gal-feature{display:grid;grid-template-columns:2fr 1fr;gap:12px}',
  '.gal-feature .gal-item{display:flex;flex-direction:column}.gal-feature .gal-item img{flex:1;height:auto;aspect-ratio:auto;min-height:130px}',
  '.gal-feature .gal-item:first-child{grid-row:span 3}.gal-feature .gal-item:first-child img{min-height:280px}',
  '.gal-zoom{display:block;cursor:zoom-in}.gal-close{display:none}',
  '.gal-item:target{position:fixed;inset:0;z-index:60;margin:0;padding:24px;background:rgba(0,0,0,.88);display:flex;flex-direction:column;align-items:center;justify-content:center}',
  '.gal-item:target img{width:auto;max-width:100%;height:auto;max-height:86vh;object-fit:contain}.gal-item:target .gal-zoom{pointer-events:none;cursor:default}',
  '.gal-item:target figcaption{color:#fff;margin-top:10px}',
  '.gal-item:target .gal-close{display:block;position:absolute;inset:0;z-index:1;color:#fff;font-size:32px;line-height:1;text-align:right;padding:18px 24px;text-decoration:none;cursor:zoom-out}',
  '@media (max-width:640px){.gal-feature{grid-template-columns:1fr}.gal-feature .gal-item:first-child{grid-row:auto}}',
].join('\n');

const BAND_CSS = [
  '.blk-band{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px 28px;padding:28px 32px;border-radius:calc(var(--r,14px) * 1.4);background:radial-gradient(circle at 90% 10%,rgba(255,255,255,.10),transparent 55%),var(--a);color:var(--on-a,#fff)}',
  '.blk-band h3{margin:0 0 4px;font-size:24px;color:inherit}.blk-band p{margin:0;color:inherit;opacity:.92;max-width:560px}',
  '.blk-band .btn{background:var(--on-a,#fff);color:var(--a);white-space:nowrap}',
  '@media (max-width:640px){.blk-band{padding:22px}}',
].join('\n');

const LAYOUT_CSS = [
  // A slow, soft drift of colour behind the hero, in the page's own colours. It is switched off for visitors who prefer less motion.
  '.hero{position:relative;overflow:hidden;isolation:isolate}.hero>.wrap{position:relative;z-index:1}',
  '.hero::before,.hero::after{content:"";position:absolute;z-index:0;border-radius:50%;pointer-events:none;filter:blur(8px)}',
  '.hero::before{width:460px;height:460px;top:-160px;right:-100px;background:radial-gradient(circle,color-mix(in srgb,var(--a) 26%,transparent),transparent 68%);animation:zf-drift 14s ease-in-out infinite alternate}',
  '.hero::after{width:380px;height:380px;bottom:-170px;left:-90px;background:radial-gradient(circle,color-mix(in srgb,var(--a2,var(--a)) 24%,transparent),transparent 68%);animation:zf-drift 18s ease-in-out -6s infinite alternate-reverse}',
  '@keyframes zf-drift{from{transform:translate(0,0) scale(1)}to{transform:translate(-36px,28px) scale(1.12)}}',
  '@keyframes zf-bgshift{0%{background-position:0% 50%}50%{background-position:100% 50%}100%{background-position:0% 50%}}',
  '.hero-image .hero-bg{background:linear-gradient(120deg,var(--a),color-mix(in srgb,var(--a2,var(--a)) 70%,#000),var(--a));background-size:220% 220%;animation:zf-bgshift 16s ease infinite}',
  '.hero-image-photo .hero-bg{animation:none;background-size:cover}',
  '@media (prefers-reduced-motion:reduce){.hero::before,.hero::after,.hero-image .hero-bg{animation:none}}',
  '.hero-centered .wrap{text-align:center}.hero-centered p.tag{margin-left:auto;margin-right:auto}.hero-centered .hero-media img{margin:0 auto}',
  '[data-sb="heroSection"][style*="text-align:left"] .wrap{text-align:left}[data-sb="heroSection"][style*="text-align:right"] .wrap{text-align:right}',
  '[data-sb="heroSection"][style*="text-align:left"] p.tag{margin-left:0;margin-right:auto}[data-sb="heroSection"][style*="text-align:center"] p.tag{margin-left:auto;margin-right:auto}[data-sb="heroSection"][style*="text-align:right"] p.tag{margin-left:auto;margin-right:0}',
  '[data-sb="heroSection"][style*="text-align:left"] .hero-media img{margin-left:0;margin-right:auto}[data-sb="heroSection"][style*="text-align:center"] .hero-media img{margin:0 auto}[data-sb="heroSection"][style*="text-align:right"] .hero-media img{margin-left:auto;margin-right:0}',
  '.hero-minimal{padding:44px 0 28px}',
  '.hero-split .hero-grid{display:grid;grid-template-columns:1fr 1fr;gap:40px;align-items:center}',
  '.hero-split .hero-media{margin:0}.hero-split .hero-media img{width:100%;aspect-ratio:3/2;max-height:440px;object-fit:cover}',
  '.hero-art-panel{position:relative;min-height:280px;border-radius:calc(var(--r,14px) * 1.5);background:radial-gradient(circle at 85% 15%,rgba(255,255,255,.18),transparent 55%),radial-gradient(circle at 12% 90%,rgba(0,0,0,.18),transparent 50%),linear-gradient(135deg,var(--a),var(--a2,var(--a)));display:flex;align-items:center;justify-content:center;overflow:hidden}',
  '.hero-art-panel::before,.hero-art-panel::after{content:"";position:absolute;border-radius:50%;border:2px solid rgba(255,255,255,.22)}.hero-art-panel::before{width:240px;height:240px;top:-80px;right:-60px}.hero-art-panel::after{width:160px;height:160px;bottom:-50px;left:-40px}',
  '.hero-art-mark{position:relative;font-size:120px;font-weight:800;line-height:1;color:var(--on-a,#fff);opacity:.92;font-family:var(--hf,inherit)}',
  '.hero-image{position:relative;overflow:hidden;padding:96px 0 84px;color:var(--on-a,#fff)}',
  '.hero-image .hero-bg{position:absolute;inset:0;background:radial-gradient(circle at 85% 15%,rgba(255,255,255,.10),transparent 55%),var(--a);background-size:cover;background-position:center}',
  '.hero-image-photo{color:#fff}.hero-image-photo .hero-bg{background-color:#111}',
  '.hero-image .wrap{position:relative}.hero-image h1{color:inherit}.hero-image p.tag{color:inherit;opacity:.92}',
  '.hero-image .btn{background:var(--on-a,#fff);color:var(--a)}.hero-image-photo .btn{background:#fff;color:var(--a)}',
  '@media (max-width:640px){.hero-split .hero-grid{grid-template-columns:minmax(0,1fr);gap:24px}.hero-art-panel{min-height:180px}.hero-art-mark{font-size:80px}.hero-image{padding:64px 0 56px}}',
].join('\n');

/** Escaped text, with any {#rrggbb|word} colour markers turned into coloured spans. */
function rich(text: string): string {
  return parseColoredText(text)
    .map((p) => (p.color ? `<span style="color:${p.color}">${esc(p.text)}</span>` : esc(p.text)))
    .join('');
}

export function renderStarterPageHtml(
  c: StarterPageContent,
  domainName: string,
  opts: { reportUrl?: string; year?: number; fontUrl?: (file: string) => string } = {},
): string {
  const designText = c.design ? designCss(c.design, opts.fontUrl ?? ((file) => `${STARTER_FONT_PUBLIC_PATH}${file}`)) : '';
  const designStyle = designText ? `${designText}\n` : '';
  const pageAnimName = c.animation && c.animation !== 'none' && (STARTER_ANIMATIONS as readonly string[]).includes(c.animation) ? c.animation : null;
  const pageAnim = pageAnimName ? ` data-pa="${pageAnimName}"` : '';
  const bgPic = c.backgroundImageDataUrl && isSafeStarterMediaDataUrl(c.backgroundImageDataUrl) ? c.backgroundImageDataUrl : null;
  const overlay = typeof c.backgroundOverlayPct === 'number' ? Math.min(80, Math.max(0, Math.round(c.backgroundOverlayPct))) : 40;
  const pageBg = bgPic
    ? `body{background-image:linear-gradient(color-mix(in srgb,var(--bg) ${overlay}%,transparent),color-mix(in srgb,var(--bg) ${overlay}%,transparent)),url('${bgPic}');background-size:cover;background-position:center;background-attachment:fixed}`
    : '';
  const animCss = pageAnimName || Object.values(c.styles ?? {}).some((s) => s.animation && s.animation !== 'none') ? ANIMATION_CSS : '';
  const accent = /^#[0-9a-fA-F]{6}$/.test(c.accentColor) ? c.accentColor : DEFAULT_ACCENT;
  const cta = c.ctaUrl && isSafeStarterLink(c.ctaUrl) ? c.ctaUrl : null;
  const external = cta !== null && cta !== '#contact' && !cta.startsWith('mailto:');
  const ctaHref = cta?.startsWith('mailto:') ? entities(cta) : cta ? esc(cta) : null;
  const mediaSrc = c.mediaDataUrl && isSafeStarterMediaDataUrl(c.mediaDataUrl) ? c.mediaDataUrl : null;
  const year = opts.year ?? new Date().getFullYear();
  const reportUrl = opts.reportUrl && /^https?:\/\//i.test(opts.reportUrl) ? esc(opts.reportUrl) : null;
  const chrome = starterChromeModel(c);
  /** An id for the menu to point at; only pages with the new header carry them, so older pages are unchanged. */
  const anchor = (id: string) => (chrome ? ` id="${id}"` : '');
  const headlinePlain = stripColorMarks(c.headline);
  const title = c.metaTitle || `${c.siteTitle}${headlinePlain && headlinePlain !== c.siteTitle ? ` | ${headlinePlain}` : ''}`;
  const summary = stripColorMarks(c.metaDescription || c.tagline || c.description).slice(0, 160);

  const renderSectionBase = (s: StarterPageContent['sections'][number], key: string): string => {
    const kind = s.kind ?? 'card';
    const st = styleAttr(c.styles?.[key], key);
    const tSt = styleAttr(c.styles?.[`${key}-title`], `${key}-title`);
    const bSt = styleAttr(c.styles?.[`${key}-body`], `${key}-body`);
    const img = s.imageDataUrl && isSafeStarterMediaDataUrl(s.imageDataUrl) ? s.imageDataUrl : null;
    const topMatch = /^card-(\d+)$/.exec(key);
    const isLoneCard = topMatch ? loneCardIdxs.has(Number(topMatch[1])) : false;
    const spanCls = s.direction === 'row' ? '' : s.direction === 'column' || isLoneCard ? ' blk-full' : '';
    const fullCls = s.direction === 'row' ? '' : 'blk-full ';
    const lines = s.body
      .split(/\r?\n/)
      .map((l) => l.replace(/^[•\-*]\s*/, '').trim())
      .filter(Boolean);
    if (kind === 'container') {
      const dir = s.direction === 'row' ? 'row' : 'column';
      const gap = typeof s.gapPx === 'number' ? s.gapPx : 12;
      const jcMap: Record<string, string> = { start: 'flex-start', center: 'center', end: 'flex-end', between: 'space-between' };
      const aiMap: Record<string, string> = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' };
      const jc = jcMap[s.justifyContent ?? 'start'] ?? 'flex-start';
      const ai = aiMap[s.alignItems ?? 'stretch'] ?? 'stretch';
      const childrenHtml = (s.children ?? []).map((ch, ci) => renderSection(ch, `${key}-${ci}`)).join('');
      const inner = childrenHtml
        ? `<div class="blk-container-items${dir === 'row' ? ' blk-row' : ''}" style="display:flex;flex-direction:${dir};gap:${gap}px;justify-content:${jc};align-items:${ai};flex-wrap:wrap">${childrenHtml}</div>`
        : '';
      return `<section class="blk-full blk-container"${st}><h3>${rich(s.title)}</h3>${s.body ? `<p>${rich(s.body)}</p>` : ''}${inner}</section>`;
    }
    if (kind === 'button') {
      const href = s.linkUrl && isSafeStarterLink(s.linkUrl) ? s.linkUrl : '#contact';
      const ext = href !== '#contact' && !href.startsWith('mailto:');
      const safeHref = href.startsWith('mailto:') ? entities(href) : esc(href);
      const align = c.styles?.[key]?.align ?? 'left';
      return `<div class="blk-full" style="text-align:${align}"><a class="btn" href="${safeHref}"${ext ? ' rel="noopener noreferrer nofollow"' : ''}${st}>${rich(s.title)}</a></div>`;
    }
    if (kind === 'divider') {
      return `<hr class="blk-full blk-div"${st}>`;
    }
    if (kind === 'spacer') {
      const h = c.styles?.[key]?.boxHeightPx ?? 32;
      return `<div class="blk-full" style="height:${h}px" aria-hidden="true"></div>`;
    }
    if (kind === 'quote') {
      return `<blockquote class="blk-full blk-quote"${st}><p${bSt}>${rich(s.body)}</p><cite${tSt}>${rich(s.title)}</cite></blockquote>`;
    }
    if (kind === 'accordion') {
      return `<details class="blk-full blk-acc"${st}><summary${tSt}>${rich(s.title)}</summary><p${bSt}>${rich(s.body)}</p></details>`;
    }
    if (kind === 'social_links') {
      const items = parseSocialLinks(s.body);
      const jc = c.styles?.[key]?.align === 'center' ? 'center' : c.styles?.[key]?.align === 'right' ? 'flex-end' : 'flex-start';
      const linksHtml = items
        .map(
          (item) =>
            `<a class="soc-btn" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer nofollow" aria-label="${esc(item.platform)}" title="${esc(item.platform)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SOCIAL_SVG[item.platform]}</svg></a>`,
        )
        .join('');
      return `<div class="${fullCls}blk-soc"${st}>${s.title ? `<h3${tSt}>${rich(s.title)}</h3>` : ''}<div class="soc-row" style="justify-content:${jc}">${linksHtml}</div></div>`;
    }
    if (kind === 'gallery') {
      const cols = s.galleryColumns && s.galleryColumns >= 2 && s.galleryColumns <= 4 ? s.galleryColumns : 3;
      const imgs = (s.galleryImages ?? []).filter((g) => isSafeStarterMediaDataUrl(g.imageDataUrl));
      const feature = s.galleryLayout === 'feature' && imgs.length >= 2;
      const zoom = s.galleryZoom === true;
      const safeKey = key.replace(/[^a-zA-Z0-9]/g, '-');
      const itemsHtml = imgs
        .map((g, gi) => {
          const img = `<img src="${esc(g.imageDataUrl)}" alt="${esc(g.alt || g.caption || s.title)}"${imageStyleAttr(c.styles?.[key])}>`;
          const id = `gal-${safeKey}-${gi}`;
          // Click to enlarge without a script: the photo's own box is the link target and grows to fill the screen.
          const body = zoom ? `<a class="gal-zoom" href="#${id}" aria-label="Enlarge photo">${img}</a><a class="gal-close" href="#gal-closed" aria-label="Close photo">&times;</a>` : img;
          return `<figure class="gal-item"${zoom ? ` id="${id}"` : ''}>${body}${g.caption ? `<figcaption>${esc(g.caption)}</figcaption>` : ''}</figure>`;
        })
        .join('');
      const gridAttr = feature ? ' class="gal-grid gal-feature"' : ` class="gal-grid" style="grid-template-columns:repeat(${cols},minmax(0,1fr))"`;
      return `<div class="blk-full blk-gal"${st}>${s.title ? `<h3${tSt}>${rich(s.title)}</h3>` : ''}${s.body ? `<p${bSt}>${rich(s.body)}</p>` : ''}${itemsHtml ? `<div${gridAttr}>${itemsHtml}</div>` : ''}</div>`;
    }
    const rowCls = s.direction === 'row' ? ' blk-row-inner' : '';
    if (kind === 'heading') {
      return `<div class="${fullCls}blk-head${rowCls}"${st}><h2${tSt}>${rich(s.title)}</h2>${s.body ? `<p${bSt}>${rich(s.body)}</p>` : ''}</div>`;
    }
    if (kind === 'text') {
      return `<div class="${fullCls}blk-text${rowCls}"${st}><h3${tSt}>${rich(s.title)}</h3><p${bSt}>${rich(s.body)}</p></div>`;
    }
    if (kind === 'image') {
      return `<figure class="blk-full blk-img"${st}>${img ? `<img src="${img}" alt="${esc(s.imageAlt || s.title)}"${imageStyleAttr(c.styles?.[key])}>` : ''}<figcaption><strong${tSt}>${rich(s.title)}</strong>${s.body ? `<span${bSt}>${rich(s.body)}</span>` : ''}</figcaption></figure>`;
    }
    if (kind === 'image_card') {
      return `<article class="card card-img${spanCls}"${st}>${img ? `<img class="card-pic" src="${img}" alt="${esc(s.imageAlt || s.title)}"${imageStyleAttr(c.styles?.[key])}>` : icon(s.icon)}<h3${tSt}>${rich(s.title)}</h3><p${bSt}>${rich(s.body)}</p></article>`;
    }
    const iconSt = c.styles?.[`${key}-icon`];
    const iconAlign = iconSt?.align ?? c.styles?.[key]?.align ?? 'left';
    const iconJc = iconAlign === 'center' ? 'center' : iconAlign === 'right' ? 'flex-end' : 'flex-start';
    const iconColorCss = iconSt?.color && /^#[0-9a-fA-F]{6}$/.test(iconSt.color) ? `;color:${iconSt.color}` : '';
    const leadRaw = img
      ? `<img class="card-ic-img" src="${img}" alt="${esc(s.imageAlt || s.title)}"${imageStyleAttr(c.styles?.[key])}>`
      : icon(s.icon);
    const lead = `<div class="ic-wrap" style="display:flex;justify-content:${iconJc}${iconColorCss}">${leadRaw}</div>`;
    if (kind === 'bullets') {
      const items = (lines.length ? lines : [s.body]).filter(Boolean).map((l) => `<li>${esc(l)}</li>`).join('');
      return `<article class="card${spanCls}"${st}>${lead}<h3${tSt}>${rich(s.title)}</h3><ul class="wlist"${bSt}>${items}</ul></article>`;
    }
    if (kind === 'points') {
      const items = (lines.length ? lines : [s.body]).filter(Boolean).map((l) => `<li><span class="pt-dot">&#10003;</span><span>${esc(l)}</span></li>`).join('');
      return `<article class="card${spanCls}"${st}>${lead}<h3${tSt}>${rich(s.title)}</h3><ul class="wpts"${bSt}>${items}</ul></article>`;
    }
    if (kind === 'stats') {
      const stats = parseStarterStats(s.body);
      if (stats.length === 0) return '';
      return `<div class="blk-full blk-stats"${st}>${s.title ? `<h3${tSt}>${rich(s.title)}</h3>` : ''}<div class="stat-row"${bSt}>${stats.map((x) => `<div class="stat"><div class="stat-v">${esc(x.value)}</div><div class="stat-l">${esc(x.label)}</div></div>`).join('')}</div></div>`;
    }
    if (kind === 'price_pills') {
      const pills = parseStarterPills(s.body);
      if (pills.length === 0) return '';
      return `<div class="blk-full blk-pills"${st}>${s.title ? `<h3${tSt}>${rich(s.title)}</h3>` : ''}<ul class="pill-list"${bSt}>${pills.map((x) => `<li class="pill${x.recommended ? ' pill-rec' : ''}"><span class="pill-l">${esc(x.label)}</span><span class="pill-p">${esc(x.price)}</span>${x.recommended ? '<em class="pill-flag">Recommended</em>' : ''}</li>`).join('')}</ul></div>`;
    }
    if (kind === 'reviews') {
      const reviews = parseStarterReviews(s.body);
      if (reviews.length === 0) return '';
      const stars = (n: number) => `<div class="rev-stars" role="img" aria-label="${n} out of 5">${'\u2605'.repeat(n)}${'\u2606'.repeat(5 - n)}</div>`;
      return `<div class="blk-full blk-reviews"${st}>${s.title ? `<h3${tSt}>${rich(s.title)}</h3>` : ''}<div class="rev-grid"${bSt}>${reviews.map((x) => `<figure class="rev">${x.rating ? stars(x.rating) : ''}<blockquote>&ldquo;${esc(x.quote)}&rdquo;</blockquote>${x.name ? `<figcaption>${esc(x.name)}</figcaption>` : ''}</figure>`).join('')}</div></div>`;
    }
    if (kind === 'booking_band') {
      const href = s.linkUrl && isSafeStarterLink(s.linkUrl) ? s.linkUrl : '#contact';
      const ext = href !== '#contact' && !href.startsWith('mailto:');
      const safeHref = href.startsWith('mailto:') ? entities(href) : esc(href);
      const btnSt = key ? styleAttr(c.styles?.[`${key}-button`], `${key}-button`) : '';
      return `<div class="blk-full blk-band${c.design && s.tone === 'secondary' ? ' band-secondary' : c.design && s.tone === 'highlight' ? ' band-highlight' : ''}"${st}><div><h3${tSt}>${rich(s.title)}</h3>${s.body ? `<p${bSt}>${rich(s.body)}</p>` : ''}</div><a class="btn" href="${safeHref}"${ext ? ' rel="noopener noreferrer nofollow"' : ''}${btnSt}>${esc(s.ctaLabel || 'Get in touch')}</a></div>`;
    }
    if (kind === 'pricing_card') {
      const items = (lines.length ? lines : [s.body]).filter(Boolean).map((l) => `<li><span class="pt-dot">&#10003;</span><span>${esc(l)}</span></li>`).join('');
      const priceHtml = s.priceLabel ? `<div class="price-tag">${esc(s.priceLabel)}</div>` : '';
      const href = s.linkUrl && isSafeStarterLink(s.linkUrl) ? s.linkUrl : '#contact';
      const ext = href !== '#contact' && !href.startsWith('mailto:');
      const safeHref = href.startsWith('mailto:') ? entities(href) : esc(href);
      const btnText = s.ctaLabel || 'Get Started';
      const btnSt = key ? styleAttr(c.styles?.[`${key}-button`], `${key}-button`) : '';
      return `<article class="card card-price${spanCls}"${st}><h3${tSt}>${rich(s.title)}</h3>${priceHtml}<ul class="wpts"${bSt}>${items}</ul><div class="price-cta"><a class="btn" href="${safeHref}"${ext ? ' rel="noopener noreferrer nofollow"' : ''}${btnSt}>${esc(btnText)}</a></div></article>`;
    }
    return `<article class="card${spanCls}"${st}>${lead}<h3${tSt}>${rich(s.title)}</h3><p${bSt}>${rich(s.body)}</p></article>`;
  };
  /** Cards can carry a small tag such as "Popular". */
  const renderSection = (s: StarterPageContent['sections'][number], key: string): string => {
    let html = renderSectionBase(s, key);
    const at = /^card-(\d+)$/.exec(key);
    if (chrome && at && starterHeadedSections(c).some((h) => h.idx === Number(at[1])) && /^<\w+(?![^>]*\sid=)/.test(html)) {
      html = html.replace(/^<(\w+)/, `<$1 id="${starterSectionAnchor(Number(at[1]))}"`);
    }
    return s.badge && html.startsWith('<article') ? html.replace(/^(<article[^>]*>)/, `$1<span class="badge">${esc(s.badge)}</span>`) : html;
  };
  const beforeHero = c.sections
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => s.placement === 'before_hero')
    .map(({ s, idx }) => renderSection(s, `card-${idx}`))
    .join('');
  const FULL_BAND_KINDS = new Set(['heading', 'text', 'image', 'quote', 'accordion', 'gallery', 'stats', 'price_pills', 'reviews', 'booking_band', 'social_links', 'spacer', 'divider']);
  const isGridCardIdx = (i: number): boolean => {
    const sec = c.sections[i];
    if (!sec || (sec.placement && sec.placement !== 'grid')) return false;
    const k = sec.kind ?? 'card';
    if (FULL_BAND_KINDS.has(k)) return false;
    if (sec.direction === 'row') return false;
    const boxW = c.styles?.[`card-${i}`]?.boxWidthPx;
    return !(typeof boxW === 'number' && boxW > 460);
  };
  const loneCardIdxs = new Set<number>();
  for (let i = 0; i < c.sections.length; i++) {
    if (!isGridCardIdx(i)) continue;
    const prevSameBand = i > 0 && isGridCardIdx(i - 1);
    const nextSameBand = i + 1 < c.sections.length && isGridCardIdx(i + 1);
    if (!prevSameBand && !nextSameBand) loneCardIdxs.add(i);
  }
  const gridGroups: Array<{ html: string; cardCount: number }> = [];
  let curGroup = '';
  let curCardCount = 0;
  for (let idx = 0; idx < c.sections.length; idx++) {
    const s = c.sections[idx]!;
    if (s.placement && s.placement !== 'grid') continue;
    if ((s.kind ?? 'card') === 'divider') {
      if (curGroup) {
        gridGroups.push({ html: curGroup, cardCount: curCardCount });
        curGroup = '';
        curCardCount = 0;
      }
      continue;
    }
    const kind = s.kind ?? 'card';
    const boxW = c.styles?.[`card-${idx}`]?.boxWidthPx;
    if (!FULL_BAND_KINDS.has(kind) && !(typeof boxW === 'number' && boxW > 460)) {
      curCardCount++;
    }
    curGroup += renderSection(s, `card-${idx}`);
  }
  if (curGroup) gridGroups.push({ html: curGroup, cardCount: curCardCount });
  const gridHtml = gridGroups
    .map(({ html: groupHtml, cardCount }, gIdx) => {
      const styleKey = gIdx === 0 ? 'gridSection' : `gridSection-${gIdx}`;
      // A band given a solid background colour (and no text colour of its own) gets readable heading text.
      const bandSt = c.styles?.[styleKey];
      let bandAttr = styleAttr(bandSt, styleKey);
      if (bandSt?.bgColor && !bandSt.color && /^#[0-9a-fA-F]{6}$/.test(bandSt.bgColor.trim())) {
        const fg = readableOn(bandSt.bgColor.trim());
        bandAttr = bandAttr.includes(' style="') ? bandAttr.replace(' style="', ` style="--bandfg:${fg};`) : `${bandAttr} style="--bandfg:${fg}"`;
      }
      // Balance columns to the actual card count in this band so 1- or 2-card bands never leave empty trailing columns.
      const cols = c.gridColumns ?? 2;
      const effectiveCols = cardCount === 1 ? 1 : cardCount === 2 && cols >= 3 ? 2 : null;
      const gridStyle = effectiveCols
        ? `padding-top:40px;grid-template-columns:repeat(${effectiveCols},minmax(0,1fr))`
        : 'padding-top:40px';
      return `<section${gIdx === 0 ? anchor(STARTER_ANCHORS.main) : ''} class="sec-div"${bandAttr}><div class="wrap grid" style="${gridStyle}">${groupHtml}</div></section>`;
    })
    .join('');
  const afterContact = c.sections
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => s.placement === 'after_contact')
    .map(({ s, idx }) => renderSection(s, `card-${idx}`))
    .join('');

  const contactForm = c.contactForm
    ? `<form class="cf" method="post" action="${CONTACT_FORM_PATH}" accept-charset="utf-8">
<input type="hidden" name="t" value="${CONTACT_FORM_TOKEN_PLACEHOLDER}">
<p class="cf-hp" aria-hidden="true"><label>Leave this empty<input type="text" name="website" tabindex="-1" autocomplete="off"></label></p>
<label>Your name<input type="text" name="name" required maxlength="${CONTACT_LIMITS.nameMax}" autocomplete="name"></label>
<label>Your email<input type="email" name="email" required maxlength="${CONTACT_LIMITS.emailMax}" autocomplete="email"></label>
<label>Message<textarea name="message" required minlength="${CONTACT_LIMITS.messageMin}" maxlength="${CONTACT_LIMITS.messageMax}" rows="5"></textarea></label>
<button class="btn" type="submit">Send message</button>
<p class="cf-note">Your name, email and message are sent to the owner of this website.</p>
</form>`
    : '';
  // The heading and the lines under it can each be styled on their own (styles `contact-title` and `contact-body`).
  const cb = styleAttr(c.styles?.['contact-body'], 'contact-body');
  const contact = starterHasContactPage(c)
    ? `<p${cb}>${esc(c.contactSummary || STARTER_CONTACT_SUMMARY)}</p>${c.contactEmail ? `<p${cb}>Email us at ${contactLink(c.contactEmail)}</p>` : ''}<p><a class="btn" href="/contact">${esc(c.contactButton || STARTER_CONTACT_BUTTON)}</a></p>`
    : c.contactEmail
      ? `<p${cb}>Email us at ${contactLink(c.contactEmail)}</p>${contactForm}`
      : contactForm || `<p class="muted"${cb}>Contact details will be added soon.</p>`;

  const heroH1 = c.styles?.headline?.hidden ? '' : `<h1${styleAttr(c.styles?.headline, 'headline')}>${rich(c.headline)}</h1>`;
  const heroTag = c.tagline && !c.styles?.tagline?.hidden ? `<p class="tag"${styleAttr(c.styles?.tagline, 'tagline')}>${rich(c.tagline)}</p>` : '';
  const heroCta = ctaHref && !c.styles?.cta?.hidden
    ? `<div style="text-align:${c.styles?.cta?.align ?? c.styles?.heroSection?.align ?? (c.layout?.hero === 'centered' ? 'center' : 'left')}"><a class="btn" href="${ctaHref}"${external ? ' rel="noopener noreferrer nofollow"' : ''}${styleAttr(c.styles?.cta, 'cta')}>${esc(c.ctaLabel)}</a></div>`
    : '';
  const heroMedia = mediaSrc
    ? `<div class="hero-media"${styleAttr(c.styles?.media, 'media')}><img src="${mediaSrc}" alt="${esc(c.mediaAlt || c.siteTitle)}"${imageStyleAttr(c.styles?.media)}></div>`
    : '';
  const heroHtml = (() => {
    const head = `<section${anchor(STARTER_ANCHORS.home)} class="hero`;
    const tail = `${beforeHero ? ' sec-div' : ''}"${styleAttr(c.styles?.heroSection, 'heroSection')}>`;
    const variant = c.layout?.hero;
    if (!variant) return `${head}${tail}<div class="wrap">\n${heroH1}\n${heroTag}\n${heroCta}\n${heroMedia}\n</div></section>`;
    if (variant === 'split' || variant === 'split-left') {
      const art = mediaSrc ? heroMedia : `<div class="hero-art-panel" aria-hidden="true"${imageStyleAttr(c.styles?.media)}><span class="hero-art-mark">${esc([...c.siteTitle.trim()][0]?.toUpperCase() ?? '')}</span></div>`;
      return `${head} hero-split${variant === 'split-left' ? ' hero-split-left' : ''}${tail}<div class="wrap hero-grid">${variant === 'split-left' ? `<div class="hero-art">${art}</div>` : ''}<div class="hero-copy">\n${heroH1}\n${heroTag}\n${heroCta}\n</div>${variant === 'split' ? `<div class="hero-art">${art}</div>` : ''}</div></section>`;
    }
    if (variant === 'image') {
      const photo = mediaSrc !== null;
      return `${head} hero-image${photo ? ' hero-image-photo' : ''}${tail}<div class="hero-bg"${photo ? ` style="background-image:linear-gradient(rgba(0,0,0,.55),rgba(0,0,0,.55)),url('${mediaSrc}')"` : ''}></div><div class="wrap">\n${heroH1}\n${heroTag}\n${heroCta}\n</div></section>`;
    }
    if (variant === 'minimal') return `${head} hero-minimal${tail}<div class="wrap">\n${heroH1}\n${heroTag}\n${heroCta}\n</div></section>`;
    return `${head} hero-centered${tail}<div class="wrap">\n${heroH1}\n${heroTag}\n${heroCta}\n${heroMedia}\n</div></section>`;
  })();
  const baseLine = chrome?.footer.copyright
    ? esc(chrome.footer.copyright)
    : `&copy; ${year} ${esc(c.siteTitle)} &middot; ${esc(domainName)} &middot; Built with Zoiko Domains${reportUrl ? ` &middot; <a href="${reportUrl}" rel="noopener noreferrer">Report this website</a>` : ''}`;
  const headerHtml = (() => {
    const hdrSt = c.styles?.headerSection;
    if (hdrSt?.hidden) return '';
    const hasHdrSt = Boolean(hdrSt || c.styles?.['mobile:headerSection']);
    const hdrAttr = hasHdrSt ? styleAttr(hdrSt, 'headerSection') : '';
    if (!chrome) {
      return `<header${hdrAttr}><div class="wrap" style="justify-content:${c.styles?.siteTitle?.align === 'center' ? 'center' : c.styles?.siteTitle?.align === 'right' ? 'flex-end' : 'flex-start'}"><span${styleAttr(c.styles?.siteTitle, 'siteTitle')}>${esc(c.siteTitle)}</span></div></header>`;
    }
    const h = chrome.header;
    const btn = h.button ? `<a class="btn zh-cta" href="${esc(h.button.url)}"${h.button.url.startsWith('http') ? ' rel="noopener noreferrer nofollow"' : ''}>${esc(h.button.label)}</a>` : '';
    const nav = h.menu.length
      ? `<input type="checkbox" id="nav-t" class="nav-t" aria-label="Open the menu"><label for="nav-t" class="nav-b" role="button" aria-label="Menu"><svg class="nav-h" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg><svg class="nav-x" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></label><nav class="zh-nav" aria-label="Main">${h.menu.map((l) => `<a href="${esc(l.href)}">${esc(l.label)}</a>`).join('')}</nav>`
      : '';
    return `<header class="zh zh-${h.layout}${h.sticky ? ' zh-sticky' : ''}"${hdrAttr}><div class="wrap zh-in"><a class="zh-brand" href="${esc(h.home)}">${h.logo && isSafeStarterMediaDataUrl(h.logo.src) ? `<img class="zh-logo" src="${h.logo.src}" alt="${esc(h.logo.alt)}" style="height:${h.logo.height}px">` : `<span${styleAttr(c.styles?.siteTitle, 'siteTitle')}>${esc(c.siteTitle)}</span>`}</a>${nav}${btn}</div></header>`;
  })();
  const footerHtml = (() => {
    const ftrSt = c.styles?.footerSection;
    if (ftrSt?.hidden) return '';
    const hasFtrSt = Boolean(ftrSt || c.styles?.['mobile:footerSection']);
    const ftrSimpleAttr = hasFtrSt ? styleAttr(ftrSt, 'footerSection') : '';
    if (!chrome || chrome.footer.layout === 'simple') return `<footer${ftrSimpleAttr}><div class="wrap">${baseLine}</div></footer>`;
    const f = chrome.footer;
    const rows = f.contact
      .map((r) => {
        if (r.kind === 'email') return `<li>${contactLink(r.value)}</li>`;
        if (r.kind === 'phone') return `<li>${r.href ? `<a href="${esc(r.href)}">${esc(r.value)}</a>` : esc(r.value)}</li>`;
        return `<li>${esc(r.value)}</li>`;
      })
      .join('');
    const social = f.social
      .map(
        (item) =>
          `<a class="soc-btn" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer nofollow" aria-label="${esc(item.platform)}" title="${esc(item.platform)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SOCIAL_SVG[item.platform]}</svg></a>`,
      )
      .join('');
    const partAttr = (k: 'footer-brand' | 'footer-explore' | 'footer-contact' | 'footer-follow' | 'footer-location' | 'footer-copyright') =>
      c.styles?.[k] || c.styles?.[`mobile:${k}`] ? styleAttr(c.styles?.[k], k) : '';
    const cols = [
      f.hideBrand ? '' : `<div${partAttr('footer-brand')}>${f.logo && isSafeStarterMediaDataUrl(f.logo.src) ? `<img class="zf-logo" src="${f.logo.src}" alt="${esc(f.logo.alt)}" style="height:${f.logo.height}px">` : `<strong class="zf-name">${esc(f.name)}</strong>`}${f.about ? `<p>${esc(f.about)}</p>` : ''}</div>`,
      f.links.length ? `<div${partAttr('footer-explore')}><h4>${esc(f.exploreTitle)}</h4><ul>${f.links.map((l) => `<li><a href="${esc(l.href)}">${esc(l.label)}</a></li>`).join('')}</ul></div>` : '',
      rows ? `<div${partAttr('footer-contact')}><h4>${esc(f.contactTitle)}</h4><ul>${rows}</ul></div>` : '',
      f.location
        ? `<div${partAttr('footer-location')}><h4>${esc(f.location.title)}</h4><ul><li><a href="${esc(f.location.href)}" target="_blank" rel="noopener noreferrer">${esc(f.location.address)}</a></li><li><a href="${esc(f.location.href)}" target="_blank" rel="noopener noreferrer">Get directions</a></li></ul></div>`
        : '',
      social ? `<div${partAttr('footer-follow')}><h4>${esc(f.followTitle)}</h4><div class="soc-row">${social}</div></div>` : '',
    ].join('');
    const dark = f.layout === 'dark' ? starterDarkFooterColours(c.design) : null;
    const ftrParts = [
      ...(dark ? [`--zf-bg:${dark.bg}`, `--zf-fg:${dark.fg}`, `--zf-mut:${dark.mut}`, `--zf-line:${dark.line}`] : []),
      ...styleParts(ftrSt),
    ];
    const ftrAnim = '';
    const ftrSb = hasFtrSt ? ' data-sb="footerSection"' : '';
    const ftrStyleAttr = `${ftrSb}${ftrAnim}${ftrParts.length ? ` style="${ftrParts.join(';')}"` : ''}`;
    return `<footer class="zf-cols${dark ? ' zf-dark' : ''}"${ftrStyleAttr}><div class="wrap"><div class="zf-grid">${cols}</div><div class="zf-base"${partAttr('footer-copyright')}>${baseLine}</div></div></footer>`;
  })();

  const mobileCssRules = Object.entries(c.styles ?? {})
    .filter(([k]) => k.startsWith('mobile:'))
    .map(([k, st]) => {
      const targetKey = k.slice(7).replace(/[^a-zA-Z0-9_-]/g, '');
      const parts = styleParts({ ...st, bgImageDataUrl: undefined }).map((p) => `${p}!important`);
      return targetKey && parts.length ? `[data-sb="${targetKey}"]{${parts.join(';')}}` : '';
    })
    .filter(Boolean)
    .join('');
  const mobileMedia = `@media (max-width:640px){.wrap{padding-left:16px;padding-right:16px}.hero{padding:44px 0 36px}[data-sb]{max-width:100%!important}.zf-grid{flex-direction:column}.zf-grid>div{flex:1 1 auto;width:auto!important}${mobileCssRules}}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${c.faviconDataUrl && isSafeStarterMediaDataUrl(c.faviconDataUrl) ? `<link rel="icon" href="${esc(c.faviconDataUrl)}">
` : ''}<meta name="description" content="${esc(summary)}">
<style>
:root{--a:${accent};--bg:#ffffff;--fg:#171717;--mut:#525252;--card:#f6f7f6;--line:#e5e5e5}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--fg:#f5f5f5;--mut:#b3b3b3;--card:#1c1c1c;--line:#2e2e2e}}
*{box-sizing:border-box}
body{margin:0;overflow-x:hidden;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
${pageBg}
${animCss}
.wrap{max-width:960px;margin:0 auto;padding:0 24px}
header{border-bottom:1px solid var(--line)}
header .wrap{display:flex;align-items:center;min-height:64px;font-weight:700;font-size:18px}
.hero{padding:72px 0 56px}
.hero h1{font-size:clamp(30px,6vw,52px);line-height:1.1;margin:0 0 16px;letter-spacing:-.02em}
.hero p.tag{font-size:20px;color:var(--mut);margin:0 0 28px}
.btn{display:inline-block;background:var(--a);color:#fff;text-decoration:none;font-weight:600;padding:13px 24px;border-radius:8px}
.cf{display:grid;gap:12px;max-width:520px;margin-top:14px}.cf label{display:grid;gap:4px;font-size:14px;font-weight:600}.cf input,.cf textarea{font:inherit;font-weight:400;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:#fff;color:var(--fg)}.cf button{border:0;cursor:pointer;justify-self:start;font:inherit;font-weight:600}.cf-note{margin:0;font-size:13px;color:var(--mut)}.cf-hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.btn:focus-visible,.mail:focus-visible{outline:3px solid var(--a);outline-offset:3px}
.hero-media{margin-top:28px}
.hero-media img{display:block;width:100%;max-height:360px;object-fit:cover;border-radius:14px;border:1px solid var(--line)}
.about{padding-top:40px;padding-bottom:40px;color:var(--mut);font-size:18px}
.about p{margin:0}
.sec-div{border-top:1px solid var(--line)}
.grid{display:grid;gap:16px;grid-template-columns:${c.gridColumns ? `repeat(${c.gridColumns},minmax(0,1fr))` : 'repeat(auto-fit,minmax(240px,1fr))'};padding-bottom:56px}
@media (max-width:640px){.grid{grid-template-columns:minmax(0,1fr)}}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:22px}
.card h3{margin:12px 0 6px;font-size:18px}.card p{margin:0;color:var(--mut)}
.card-pic{display:block;width:100%;height:160px;object-fit:cover;border-radius:8px;margin-bottom:4px}
.card-ic-img{display:block;width:40px;height:40px;border-radius:8px;object-fit:cover}
.blk-full{grid-column:1 / -1}
.blk-container{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:28px}.blk-container h3{margin:0 0 8px;font-size:20px}.blk-container p{margin:0;color:var(--mut);white-space:pre-line}.blk-container-items{margin-top:16px}.blk-container-items.blk-row>*{flex:1 1 200px}
.blk-div{border:0;border-top:2px solid var(--line);margin:8px 0;width:100%}
.blk-quote{margin:0;background:var(--card);border:1px solid var(--line);border-left:4px solid var(--a);border-radius:12px;padding:20px 24px}.blk-quote p{margin:0 0 8px;font-style:italic;font-size:17px}.blk-quote cite{font-style:normal;font-weight:600;color:var(--mut);font-size:14px}
.blk-acc{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 20px}.blk-acc summary{cursor:pointer;font-weight:600;font-size:16px;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:16px}.blk-acc summary::-webkit-details-marker{display:none}.blk-acc summary::marker{content:''}.blk-acc summary::after{content:'+';flex:none;font-size:24px;font-weight:400;line-height:1;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;border:0;color:inherit}.blk-acc[open] summary::after{content:'\\00d7'}.blk-acc p{margin:10px 0 0;color:var(--mut);white-space:pre-line}
.blk-soc{padding:8px 0}.blk-soc h3{margin:0 0 10px;font-size:16px}.soc-row{display:flex;flex-wrap:wrap;gap:10px}.soc-btn{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:9999px;border:1px solid var(--line);background:var(--card);color:var(--fg);text-decoration:none}.soc-btn svg{width:18px;height:18px}.soc-btn:hover{border-color:var(--a);color:var(--a)}
.blk-gal{padding:8px 0}.blk-gal h3{margin:0 0 4px;font-size:18px}.blk-gal p{margin:0 0 12px;color:var(--mut)}.gal-grid{display:grid;gap:12px}.gal-item{margin:0}.gal-item img{display:block;width:100%;aspect-ratio:4/3;height:auto;object-fit:cover;border-radius:10px;border:1px solid var(--line)}.gal-item figcaption{margin-top:4px;font-size:13px;color:var(--mut)}
@media (max-width:640px){.gal-grid{grid-template-columns:1fr!important}}
.sec-div[style*="--bandfg"] .blk-head h2,.sec-div[style*="--bandfg"] .blk-head p,.sec-div[style*="--bandfg"] .blk-text{color:var(--bandfg)}.blk-head{padding:12px 0 4px}.blk-head h2{margin:0 0 6px;font-size:26px;letter-spacing:-.01em}.blk-head p{margin:0;color:var(--mut)}
.blk-text{padding:8px 0}.blk-text h3{margin:0 0 6px;font-size:18px}.blk-text p{margin:0;color:var(--mut);white-space:pre-line}
.blk-text[style*="font-size"] h3,.blk-text[style*="font-size"] p,.card[style*="font-size"] h3,.card[style*="font-size"] p{font-size:inherit}
.blk-text[style*="font-weight"] h3,.card[style*="font-weight"] h3{font-weight:inherit}
.blk-row-inner{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 12px}.blk-row-inner h2,.blk-row-inner h3{margin:0}
.blk-img{margin:0}.blk-img img{display:block;width:100%;max-height:360px;object-fit:cover;border-radius:12px;border:1px solid var(--line)}.blk-img figcaption{margin-top:8px;display:flex;flex-direction:column;gap:2px;font-size:14px;color:var(--mut)}.blk-img figcaption strong{color:var(--fg)}
.wlist{margin:8px 0 0;padding-left:18px;color:var(--mut)}.wlist li{margin:4px 0}
.wpts{list-style:none;margin:8px 0 0;padding:0;color:var(--mut)}.wpts li{display:flex;gap:8px;align-items:flex-start;margin:5px 0}.pt-dot{color:var(--a);font-weight:700}
[data-sb][style*="text-align:center"] .wpts li,[style*="text-align:center"]>.wpts li{justify-content:center}
[data-sb][style*="text-align:right"] .wpts li,[style*="text-align:right"]>.wpts li{justify-content:flex-end}
[data-sb^="gridSection"][style*="text-align:center"] .ic-wrap{justify-content:center!important}
[data-sb^="gridSection"][style*="text-align:right"] .ic-wrap{justify-content:flex-end!important}
.card-price{display:flex;flex-direction:column}.price-tag{font-size:28px;font-weight:800;color:var(--a);margin:6px 0 10px;line-height:1.1}.price-cta{margin-top:auto;padding-top:16px}.price-cta .btn{width:100%;text-align:center}
.ic{width:28px;height:28px;color:var(--a)}.ic-wrap[style*="color"] .ic{color:inherit}
#contact{border-top:1px solid var(--line);padding:40px 0}
#contact h2{margin:0 0 8px}.muted{color:var(--mut)}
.mail{color:var(--a);font-weight:600}
.mail::before{content:attr(data-u) "\\40" attr(data-d)}
footer{border-top:1px solid var(--line);padding:24px 0;color:var(--mut);font-size:14px}
footer a{color:inherit}
footer[style*="color"] .zf-name,footer[style*="color"] h4,footer[style*="color"] .zf-base,footer .zf-grid>div[style*="color"] h4,footer .zf-grid>div[style*="color"] .zf-name{color:inherit}
footer[style*="text-align:center"] .soc-row,[data-sb="footer-follow"][style*="text-align:center"] .soc-row,.blk-soc[style*="text-align:center"] .soc-row{justify-content:center}
footer[style*="text-align:right"] .soc-row,[data-sb="footer-follow"][style*="text-align:right"] .soc-row,.blk-soc[style*="text-align:right"] .soc-row{justify-content:flex-end}
header[data-sb="headerSection"][style*="text-align:center"] .zh-in{justify-content:center}
header[data-sb="headerSection"][style*="text-align:center"] .zh-brand{margin-right:0}
header[data-sb="headerSection"][style*="text-align:right"] .zh-in{justify-content:flex-end}
header[data-sb="headerSection"][style*="text-align:right"] .zh-brand{margin-right:0}
header.zh-stacked[data-sb="headerSection"][style*="text-align:center"] .zh-in{align-items:center}
header.zh-stacked[data-sb="headerSection"][style*="text-align:right"] .zh-in{align-items:flex-end}
[data-sb="descriptionSection"][style*="text-align:center"] .about p,[data-sb="description"][style*="text-align:center"] p{margin-left:auto;margin-right:auto}
[data-sb="descriptionSection"][style*="text-align:right"] .about p,[data-sb="description"][style*="text-align:right"] p{margin-left:auto;margin-right:0}
[data-sb^="footer-"][style*="font-size"] :is(h4,.zf-name,p,a,li,span){font-size:inherit}[data-sb^="footer-"][style*="font-weight"] :is(h4,.zf-name,a){font-weight:inherit}
[data-sb="contact"][style*="font-size"] :is(h2,p){font-size:inherit}[data-sb="contact"][style*="color:"] :is(h2,p){color:inherit}
[data-sb="contactSection"][style*="text-align:center"] .cf,[data-sb="contact"][style*="text-align:center"] .cf{margin-left:auto;margin-right:auto}
[data-sb="contactSection"][style*="text-align:center"] .cf button,[data-sb="contact"][style*="text-align:center"] .cf button{justify-self:center}
[data-sb="contactSection"][style*="text-align:right"] .cf,[data-sb="contact"][style*="text-align:right"] .cf{margin-left:auto;margin-right:0}
[data-sb="contactSection"][style*="text-align:right"] .cf button,[data-sb="contact"][style*="text-align:right"] .cf button{justify-self:end}
footer[style*="text-align:center"] .zf-logo,[data-sb="footer-brand"][style*="text-align:center"] .zf-logo{margin-left:auto;margin-right:auto}
footer[style*="text-align:right"] .zf-logo,[data-sb="footer-brand"][style*="text-align:right"] .zf-logo{margin-left:auto;margin-right:0}
${designStyle}${chrome ? CHROME_CSS + '\n' : ''}${c.layout ? LAYOUT_CSS + '\n' : ''}${c.siteFont && FONT_STACKS[c.siteFont] ? `html body,html body :is(h1,h2,h3,h4,h5,h6,p,a,li,span,div,button,input,textarea,label,summary,small,blockquote,figcaption,header .wrap){font-family:${FONT_STACKS[c.siteFont]}}\n` : ''}${hasBand(c.sections) ? BAND_CSS + '\n' : ''}${usesRichBlocks(c.sections) ? RICH_CSS + '\n' : ''}${usesGalleryOptions(c.sections) ? GALLERY_CSS + '\n' : ''}${c.layout ? layoutVariantCss(c.layout, { card: '.card', head: '.blk-head', icon: '.card .ic', rich: '.blk-stats h3,.blk-pills h3,.blk-reviews h3', v: (n) => `--${n}` }) + '\n' + POLISH_CSS + (c.gridColumns ? '' : FOUR_UP_CSS + TWO_UP_CSS + ONE_UP_CSS) + '\n' : ''}${mobileMedia}
</style>
</head>
<body${pageAnim}>
${headerHtml}
<main>
${beforeHero ? `<section class="wrap grid" style="padding-top:28px;padding-bottom:28px">${beforeHero}</section>` : ''}
${c.styles?.heroSection?.hidden ? '' : heroHtml}
${c.description ? `<section${anchor(STARTER_ANCHORS.about)} class="sec-div"${styleAttr(c.styles?.descriptionSection, 'descriptionSection')}><div class="wrap about"${styleAttr(c.styles?.description, 'description')}><p>${rich(c.description)}</p></div></section>` : ''}
${gridHtml}
${c.styles?.contactSection?.hidden ? '' : `<section id="contact"${styleAttr(c.styles?.contactSection, 'contactSection')}><div class="wrap"${styleAttr(c.styles?.contact, 'contact')}><h2${styleAttr(c.styles?.['contact-title'], 'contact-title')}>${esc(c.contactHeading || 'Get in touch')}</h2>${contact}</div>${afterContact ? `<div class="wrap grid" style="padding-top:16px;padding-bottom:0">${afterContact}</div>` : ''}</section>`}
</main>
${footerHtml}
</body>
</html>`;
}
