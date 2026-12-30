import {
  isSafeStarterMediaDataUrl,
  starterIntakeQuestions,
  STARTER_DESIGN_FONT_IDS,
  STARTER_DESIGN_PRESET_IDS,
  STARTER_DESIGN_RADII,
  type StarterIntake,
  type StarterIntakeBranding,
  type StarterIntakeContent,
  type StarterIntakeLinks,
  STARTER_SOCIAL_PLATFORMS,
  STARTER_INTAKE_PAGES,
  STARTER_INTAKE_TONES,
  type StarterIntakeFinish,
  type StarterIntakePage,
  type StarterIntakeKey,
  type StarterPageCategory,
} from '@zoiko/shared';

/**
 * State of the guided questions shown before the first build. Pure functions, so the rules
 * (what "Decide for me" does, what is sent) can be tested without a browser.
 */

export interface IntakeFieldState {
  value: string;
  /** The customer pressed "Decide for me" for this question. */
  decided: boolean;
}

export interface IntakeContactState {
  phone: string;
  address: string;
  hours: string;
}

/** The brand step's fields, named as in the server's StarterIntakeBranding. */
export const BRANDING_KEYS = [
  'primary', 'secondary', 'highlight', 'scheme', 'radius', 'headingFont', 'bodyFont', 'presetId', 'logoDataUrl', 'faviconDataUrl',
] as const;
export type BrandingKey = (typeof BRANDING_KEYS)[number];
/** Each brand field is typed or picked, or left to the builder ("Decide for me"). */
export type IntakeBrandingState = Record<BrandingKey, IntakeFieldState>;

/** The content step. An empty field means "decide for me"; nothing here is ever required. */
export interface IntakeContentState {
  tagline: string;
  ctaLabel: string;
  services: Array<{ title: string; body: string }>;
  testimonials: Array<{ quote: string; name: string }>;
  gallery: string[];
  links: Record<(typeof STARTER_SOCIAL_PLATFORMS)[number], string>;
}

export const CONTENT_LIMITS = { tagline: 140, ctaLabel: 28, services: 8, serviceTitle: 40, serviceBody: 200, testimonials: 4, quote: 160, person: 40, gallery: 4, link: 120 } as const;

/** The last step. Empty means "decide for me"; Home is always there. */
export interface IntakeFinishState {
  pages: StarterIntakePage[];
  contactForm: '' | 'on' | 'off';
  tone: StarterIntakeFinish['tone'];
}

export interface IntakeFormState {
  fields: Partial<Record<StarterIntakeKey, IntakeFieldState>>;
  contact: IntakeContactState;
  branding: IntakeBrandingState;
  content: IntakeContentState;
  finish: IntakeFinishState;
}

export const INTAKE_ANSWER_MAX = 200;
/** Steps shown in the counter: category, about, look & brand, content & links, then the final describe-and-build screen. */
export const INTAKE_STEP_TOTAL = 5;
const CONTACT_MAX = { phone: 40, address: 160, hours: 160 } as const;

export function emptyBranding(): IntakeBrandingState {
  const out = {} as IntakeBrandingState;
  for (const k of BRANDING_KEYS) out[k] = { value: '', decided: false };
  return out;
}

export function emptyContent(): IntakeContentState {
  const links = {} as IntakeContentState['links'];
  for (const p of STARTER_SOCIAL_PLATFORMS) links[p] = '';
  return { tagline: '', ctaLabel: '', services: [], testimonials: [], gallery: [], links };
}

export function emptyIntakeForm(): IntakeFormState {
  return { fields: {}, contact: { phone: '', address: '', hours: '' }, branding: emptyBranding(), content: emptyContent(), finish: emptyFinish() };
}

export function emptyFinish(): IntakeFinishState {
  return { pages: [], contactForm: '', tone: '' };
}

/** Ticks a page on or off. Pages keep the order the customer sees them in. */
export function togglePage(form: IntakeFormState, page: StarterIntakePage): IntakeFormState {
  const on = form.finish.pages.includes(page);
  const next = on ? form.finish.pages.filter((p) => p !== page) : STARTER_INTAKE_PAGES.filter((p) => p === page || form.finish.pages.includes(p));
  return { ...form, finish: { ...form.finish, pages: [...next] } };
}

/** Choosing the same contact form option again goes back to "decide for me". */
export function setContactForm(form: IntakeFormState, v: 'on' | 'off'): IntakeFormState {
  return { ...form, finish: { ...form.finish, contactForm: form.finish.contactForm === v ? '' : v } };
}

export function setTone(form: IntakeFormState, tone: IntakeFinishState['tone']): IntakeFormState {
  const t = (STARTER_INTAKE_TONES as readonly string[]).includes(tone) && form.finish.tone !== tone ? tone : '';
  return { ...form, finish: { ...form.finish, tone: t } };
}

export function decideFinish(form: IntakeFormState): IntakeFormState {
  return { ...form, finish: emptyFinish() };
}

export function finishForIntake(f: IntakeFinishState): StarterIntakeFinish | null {
  return f.pages.length || f.contactForm || f.tone ? { pages: f.pages, contactForm: f.contactForm, tone: f.tone } : null;
}

/** The server accepts plain text only: no angle brackets and no control characters. */
export function cleanIntakeText(text: string, max: number): string {
  return text.replace(/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max);
}

/** Typing an answer cancels "Decide for me" for that question. */
export function setFieldValue(form: IntakeFormState, key: StarterIntakeKey, value: string): IntakeFormState {
  return { ...form, fields: { ...form.fields, [key]: { value: cleanIntakeText(value, INTAKE_ANSWER_MAX), decided: false } } };
}

/** "Decide for me" on one question, pressed again to go back to typing. */
export function toggleDecided(form: IntakeFormState, key: StarterIntakeKey): IntakeFormState {
  const now = form.fields[key]?.decided ?? false;
  return { ...form, fields: { ...form.fields, [key]: { value: '', decided: !now } } };
}

export function setContactValue(form: IntakeFormState, field: keyof IntakeContactState, value: string): IntakeFormState {
  return { ...form, contact: { ...form.contact, [field]: cleanIntakeText(value, CONTACT_MAX[field]) } };
}

const BRANDING_TEXT_MAX = 160_000;

/** What a brand field holds while it is being typed: colours stay short and hex-like; images are kept whole. */
function cleanBrandingValue(key: BrandingKey, value: string): string {
  if (key === 'primary' || key === 'secondary' || key === 'highlight') return value.replace(/[^#0-9a-fA-F]/g, '').slice(0, 7);
  return value.trim().slice(0, BRANDING_TEXT_MAX);
}

/** Typing or picking a brand value cancels "Decide for me" for that field. */
export function setBrandingValue(form: IntakeFormState, key: BrandingKey, value: string): IntakeFormState {
  return { ...form, branding: { ...form.branding, [key]: { value: cleanBrandingValue(key, value), decided: false } } };
}

/** "Decide for me" on one brand field, pressed again to go back to choosing. */
export function toggleBrandingDecided(form: IntakeFormState, key: BrandingKey): IntakeFormState {
  const now = form.branding[key].decided;
  return { ...form, branding: { ...form.branding, [key]: { value: '', decided: !now } } };
}

/** "Decide everything for me" on the brand step: the whole look is left to the builder. */
export function decideBranding(form: IntakeFormState): IntakeFormState {
  const branding = {} as IntakeBrandingState;
  for (const k of BRANDING_KEYS) branding[k] = { value: '', decided: true };
  return { ...form, branding };
}

/** "Decide everything for me" on the questions step: every question of this website type is left to the builder. */
export function decideQuestions(category: StarterPageCategory, form: IntakeFormState): IntakeFormState {
  const fields: IntakeFormState['fields'] = {};
  for (const q of starterIntakeQuestions(category)) fields[q.key] = { value: '', decided: true };
  return { ...form, fields };
}

/** Everything at once: every question of this website type, and the whole look, is left to the builder. */
export function decideEverything(category: StarterPageCategory, form: IntakeFormState): IntakeFormState {
  return decideFinish(decideContent(decideBranding(decideQuestions(category, form))));
}

type ContentText = 'tagline' | 'ctaLabel';

export function setContentText(form: IntakeFormState, key: ContentText, value: string): IntakeFormState {
  return { ...form, content: { ...form.content, [key]: cleanIntakeText(value, CONTENT_LIMITS[key]) } };
}

export function setSocialLink(form: IntakeFormState, platform: keyof IntakeContentState['links'], value: string): IntakeFormState {
  return { ...form, content: { ...form.content, links: { ...form.content.links, [platform]: cleanIntakeText(value, CONTENT_LIMITS.link) } } };
}

export function addService(form: IntakeFormState): IntakeFormState {
  if (form.content.services.length >= CONTENT_LIMITS.services) return form;
  return { ...form, content: { ...form.content, services: [...form.content.services, { title: '', body: '' }] } };
}
export function setService(form: IntakeFormState, i: number, part: 'title' | 'body', value: string): IntakeFormState {
  const max = part === 'title' ? CONTENT_LIMITS.serviceTitle : CONTENT_LIMITS.serviceBody;
  const services = form.content.services.map((s, n) => (n === i ? { ...s, [part]: cleanIntakeText(value, max) } : s));
  return { ...form, content: { ...form.content, services } };
}
export function removeService(form: IntakeFormState, i: number): IntakeFormState {
  return { ...form, content: { ...form.content, services: form.content.services.filter((_, n) => n !== i) } };
}

export function addTestimonial(form: IntakeFormState): IntakeFormState {
  if (form.content.testimonials.length >= CONTENT_LIMITS.testimonials) return form;
  return { ...form, content: { ...form.content, testimonials: [...form.content.testimonials, { quote: '', name: '' }] } };
}
export function setTestimonial(form: IntakeFormState, i: number, part: 'quote' | 'name', value: string): IntakeFormState {
  const max = part === 'quote' ? CONTENT_LIMITS.quote : CONTENT_LIMITS.person;
  const testimonials = form.content.testimonials.map((t, n) => (n === i ? { ...t, [part]: cleanIntakeText(value, max) } : t));
  return { ...form, content: { ...form.content, testimonials } };
}
export function removeTestimonial(form: IntakeFormState, i: number): IntakeFormState {
  return { ...form, content: { ...form.content, testimonials: form.content.testimonials.filter((_, n) => n !== i) } };
}

export function addGalleryImage(form: IntakeFormState, dataUrl: string): IntakeFormState {
  if (form.content.gallery.length >= CONTENT_LIMITS.gallery || !isSafeStarterMediaDataUrl(dataUrl)) return form;
  return { ...form, content: { ...form.content, gallery: [...form.content.gallery, dataUrl] } };
}
export function removeGalleryImage(form: IntakeFormState, i: number): IntakeFormState {
  return { ...form, content: { ...form.content, gallery: form.content.gallery.filter((_, n) => n !== i) } };
}

/** "Decide everything for me" on the content step: nothing is given, so the builder writes it all. */
export function decideContent(form: IntakeFormState): IntakeFormState {
  return { ...form, content: emptyContent() };
}

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const oneOf = (list: readonly string[], v: string) => (list.includes(v) ? v : '');

/**
 * The brand fields that are really set. Anything unfinished or not allowed (half-typed colour, unknown font, an image
 * the server would refuse) counts as empty, so the build is never blocked. Null when nothing was chosen.
 */
export function brandingForIntake(b: IntakeBrandingState): StarterIntakeBranding | null {
  const v = (k: BrandingKey) => (b[k].decided ? '' : b[k].value.trim());
  const colour = (k: BrandingKey) => (HEX6.test(v(k)) ? v(k).toLowerCase() : '');
  const image = (k: BrandingKey) => (isSafeStarterMediaDataUrl(v(k)) ? v(k) : '');
  const out: StarterIntakeBranding = {
    primary: colour('primary'),
    secondary: colour('secondary'),
    highlight: colour('highlight'),
    scheme: v('scheme') === 'light' || v('scheme') === 'dark' ? (v('scheme') as 'light' | 'dark') : '',
    radius: oneOf(STARTER_DESIGN_RADII, v('radius')) as StarterIntakeBranding['radius'],
    headingFont: oneOf(STARTER_DESIGN_FONT_IDS, v('headingFont')) as StarterIntakeBranding['headingFont'],
    bodyFont: oneOf(STARTER_DESIGN_FONT_IDS, v('bodyFont')) as StarterIntakeBranding['bodyFont'],
    presetId: oneOf(STARTER_DESIGN_PRESET_IDS, v('presetId')) as StarterIntakeBranding['presetId'],
    logoDataUrl: image('logoDataUrl'),
    faviconDataUrl: image('faviconDataUrl'),
  };
  return Object.values(out).some((x) => x !== '') ? out : null;
}

/** Only what is really filled in: half-filled rows are dropped, so a build is never blocked. Null when nothing was given. */
export function contentForIntake(c: IntakeContentState): StarterIntakeContent | null {
  const out: StarterIntakeContent = {
    tagline: c.tagline.trim(),
    ctaLabel: c.ctaLabel.trim(),
    services: c.services.map((s) => ({ title: s.title.trim(), body: s.body.trim() })).filter((s) => s.title),
    testimonials: c.testimonials.map((t) => ({ quote: t.quote.trim(), name: t.name.trim() })).filter((t) => t.quote),
    gallery: c.gallery.filter((g) => isSafeStarterMediaDataUrl(g)),
  };
  return out.tagline || out.ctaLabel || out.services.length || out.testimonials.length || out.gallery.length ? out : null;
}

export function linksForIntake(c: IntakeContentState): StarterIntakeLinks | null {
  const out = {} as StarterIntakeLinks;
  for (const p of STARTER_SOCIAL_PLATFORMS) out[p] = c.links[p].trim();
  return Object.values(out).some((v) => v) ? out : null;
}

/**
 * What is sent to the server. A question that was skipped or left empty counts as "decided",
 * so nothing blocks the build and the builder knows it may choose.
 */
export function buildIntake(category: StarterPageCategory, form: IntakeFormState): StarterIntake {
  const answers = starterIntakeQuestions(category).map((q) => {
    const f = form.fields[q.key];
    const value = f && !f.decided ? f.value.trim() : '';
    return { key: q.key, value, source: value ? ('customer' as const) : ('decided' as const) };
  });
  const phone = form.contact.phone.trim();
  const address = form.contact.address.trim();
  const hours = form.contact.hours.trim();
  const branding = brandingForIntake(form.branding);
  const content = contentForIntake(form.content);
  const links = linksForIntake(form.content);
  const finish = finishForIntake(form.finish);
  return {
    version: 1,
    answers,
    ...(phone || address || hours ? { contact: { phone, address, hours } } : {}),
    ...(branding ? { branding } : {}),
    ...(content ? { content } : {}),
    ...(links ? { links } : {}),
    ...(finish ? { finish } : {}),
  };
}

/**
 * A name typed on the last step wins over "Decide for me" on the questions step, so the builder
 * never replaces a name the customer actually wrote.
 */
export function withTypedName(intake: StarterIntake, typedName: string): StarterIntake {
  const name = cleanIntakeText(typedName, INTAKE_ANSWER_MAX).trim();
  if (!name) return intake;
  const answers = intake.answers.map((a) => (a.key === 'name' ? { ...a, value: name, source: 'customer' as const } : a));
  return { ...intake, answers };
}

/** The business name the customer typed, or '' when it was left for the builder to decide. */
export function nameFromForm(form: IntakeFormState): string {
  const f = form.fields.name;
  return f && !f.decided ? f.value.trim() : '';
}
