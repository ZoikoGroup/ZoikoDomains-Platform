import { isSafeStarterMediaDataUrl, type StarterPageContent } from '@zoiko/shared';
import { checkText } from './starter-page-policy.js';
import { cleanAlt, mediaContext } from './starter-media.js';

// Pictures the AI draws for a customer's website: the main (hero) picture, gallery photos, picture cards and the
// page background. Each picture is made from the customer's own idea (when they give one) plus what the page is
// about and how it looks (name, answers to the guided questions, colours, mood), then shrunk to the embedded size
// limit. Anything that goes wrong returns nothing, so a page never breaks because a picture could not be drawn.

export type ImageAspect = '16:9' | '4:3' | '1:1';
export type ImageSlot = 'hero' | 'gallery' | 'card' | 'background';

export interface DrawnImage {
  dataUrl: string;
  alt: string;
}

/** Draws one picture. Returns null when it could not (no key, provider error, blocked, too large). */
export type ImageDrawer = (req: { prompt: string; aspect: ImageAspect }) => Promise<Buffer | null>;

/** Most bytes a picture may be, so its data address stays under the 160,000 character limit. */
export const MAX_AI_IMAGE_BYTES = 112_000;
const WIDTHS: Record<ImageAspect, number[]> = { '16:9': [1200, 960, 760, 560], '4:3': [960, 760, 600, 460], '1:1': [720, 600, 480, 360] };
const QUALITIES = [82, 70, 58, 46, 36];

/** Shrinks a picture to the embedded size limit as WebP. Returns null when it cannot be made small enough. */
export async function shrinkToDataUrl(raw: Buffer, aspect: ImageAspect): Promise<string | null> {
  const { default: sharp } = await import('sharp');
  for (const width of WIDTHS[aspect]) {
    for (const quality of QUALITIES) {
      const out = await sharp(raw).rotate().resize({ width, withoutEnlargement: true }).webp({ quality }).toBuffer();
      if (out.length <= MAX_AI_IMAGE_BYTES) {
        const url = `data:image/webp;base64,${out.toString('base64')}`;
        if (isSafeStarterMediaDataUrl(url)) return url;
      }
    }
  }
  return null;
}

export interface GeminiImageOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Pause before the one retry, in milliseconds. */
  retryDelayMs?: number;
  log?: (message: string) => void;
}

/** A drawer that uses Google's Gemini image model. The key goes in a header so it never appears in a log line. */
export function createGeminiImageDrawer(opts: GeminiImageOptions): ImageDrawer {
  const model = opts.model?.trim() || 'gemini-3.1-flash-image';
  const doFetch = opts.fetchImpl ?? fetch;
  const once = async (prompt: string, aspect: ImageAspect): Promise<{ bytes: Buffer | null; retry: boolean }> => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 60_000);
    try {
      const res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
        signal: ctl.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: aspect } },
        }),
      });
      if (!res.ok) {
        opts.log?.(`AI image request failed: HTTP ${res.status}`);
        return { bytes: null, retry: res.status === 429 || res.status >= 500 };
      }
      const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string } }> } }> };
      const data = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
      if (!data) opts.log?.('AI image reply had no picture');
      return { bytes: data ? Buffer.from(data, 'base64') : null, retry: !data };
    } catch (err) {
      opts.log?.(`AI image request error: ${(err as Error).name === 'AbortError' ? 'timed out' : (err as Error).message}`);
      return { bytes: null, retry: true };
    } finally {
      clearTimeout(timer);
    }
  };
  // One retry: a rate limit, a server error or a reply with no picture is usually gone a moment later.
  return async ({ prompt, aspect }) => {
    const first = await once(prompt, aspect);
    if (first.bytes || !first.retry) return first.bytes;
    await new Promise((r) => setTimeout(r, opts.retryDelayMs ?? 800));
    return (await once(prompt, aspect)).bytes;
  };
}

// ----------------------------------------------------------------------------- the idea

export const MAX_IDEA_CHARS = 240;

/** The customer's own words for a picture, cleaned. Null when empty or not allowed on a hosted page. */
export function cleanImageIdea(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw
    .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
    .replace(/[<>{}[\]\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_IDEA_CHARS);
  if (t.length < 3) return null;
  return checkText([t]).ok ? t : null;
}

const MOOD_WORDS: Record<string, string> = {
  modern: 'clean, modern and crisp',
  elegant: 'refined, elegant and calm',
  bold: 'bold, high-contrast and energetic',
  playful: 'bright, friendly and playful',
  warm: 'warm, inviting and natural',
  minimal: 'minimal, airy and uncluttered',
  dark: 'moody, dark and cinematic',
};

/** A colour in plain words ("deep teal", "soft mint white"), because a picture model follows names better than hex codes. */
export function colourName(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 'neutral';
  const n = parseInt(m[1]!, 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  const tone = l > 0.88 ? 'very light' : l > 0.7 ? 'soft' : l > 0.45 ? '' : l > 0.25 ? 'deep' : 'very dark';
  if (sat < 0.1) return l > 0.88 ? 'off-white' : l > 0.65 ? 'light grey' : l > 0.35 ? 'mid grey' : l > 0.15 ? 'charcoal' : 'near black';
  const hue =
    h < 15 || h >= 345 ? 'red' : h < 40 ? 'orange' : h < 65 ? 'yellow' : h < 90 ? 'lime' : h < 160 ? 'green' : h < 185 ? 'teal' : h < 205 ? 'cyan' : h < 250 ? 'blue' : h < 280 ? 'indigo' : h < 320 ? 'purple' : 'pink';
  const warm = l > 0.88 && sat > 0.1 ? ' white' : '';
  return `${tone ? tone + ' ' : ''}${hue}${warm}`.trim();
}

/** The page's colours and mood, in words a picture model can follow, so the picture sits naturally on the page. */
export function lookWords(content: StarterPageContent): string {
  const d = content.design;
  if (!d) return `a calm colour harmony around ${colourName(content.accentColor)}`;
  const p = d.palette;
  const bg = colourName(p.background);
  return (
    `${MOOD_WORDS[d.mood] ?? 'modern'} mood on a ${d.scheme === 'dark' ? 'dark' : 'light'} page. The page background is ${bg}, panels are ${colourName(p.surface)}, ` +
    `the main accent is ${colourName(p.primary)}, the second colour ${colourName(p.secondary)} and a small highlight of ${colourName(p.highlight)}. ` +
    `Let these colours appear naturally in the scene (walls, surfaces, clothing, props, light) and grade the whole photo so it sits comfortably on a ${bg} page, with nothing that clashes`
  );
}

const NO_TEXT = 'Full-bleed image that fills the whole frame edge to edge: no borders, frames, mats, margins or blank bands. Do not draw any text, letters, numbers, logos, watermarks, signs with writing, or user-interface mock-ups. No distorted hands or faces.';
/** Asks for an authentic photo, not a stock-photo look. */
const NATURAL =
  'Make it look like an authentic, candid photograph taken on a real camera by someone who works there: natural imperfections, slightly uneven real-world light, real textures and lived-in surroundings, people with natural expressions who are not looking at the camera, no perfect symmetry, no studio or flash lighting, no HDR, no over-saturation, no plastic skin, no generic stock-photo staging.';

/**
 * An art direction for each mood, so the pictures look made for this website (one consistent, designed style) and not
 * like generic stock photos. A customer who asks for a real photo gets the natural-photo wording instead.
 */
const ART_STYLE: Record<string, string> = {
  modern: 'a polished, contemporary commercial visual: clean 3D-rendered or precisely lit still-life style, soft gradients, crisp shapes, premium product-advert quality',
  elegant: 'a luxurious editorial image: dramatic soft directional light, rich tonal colour grade, refined composition, magazine-cover quality, shallow depth of field',
  bold: 'a bold graphic visual: strong shapes, high contrast, punchy saturated colour, dynamic diagonal composition, stylised like a modern poster',
  playful: 'a bright, friendly modern illustration: smooth shapes, cheerful saturated colour, charming characters and objects, flat-and-soft shading, professional app-store quality',
  warm: 'a warm, cinematic image with a gentle painterly feel: golden light, rich natural colour, cosy depth, beautifully composed like a film still',
  minimal: 'a minimal, airy composition: one clear subject, generous empty space, soft shadows, calm pastel colour blocks, architectural simplicity',
  dark: 'a moody cinematic image: deep shadows, glowing rim light and gentle colour glow in the accent colours, high-end night-time atmosphere',
};
const WANTS_PHOTO = /\b(photo|photograph|photographic|realistic|real life|real-life|camera)\b/i;
const designedStyle = (content: StarterPageContent, idea: string | null | undefined): string => {
  if (idea && WANTS_PHOTO.test(idea)) return NATURAL;
  const style = ART_STYLE[content.design?.mood ?? 'modern'] ?? ART_STYLE.modern!;
  return `Art direction: ${style}. It must look intentionally designed and art-directed for this brand, not like a generic stock photograph. Centre the picture on the subject, objects and atmosphere; avoid posed office scenes, people smiling at a laptop, handshakes and clichés. If people appear, keep them small, stylised or seen from behind, never staring at the camera. Rich detail, beautiful lighting and a cohesive colour palette.`;
};

/** What the business is, from its name, category and the customer's own answers. */
export function businessWords(content: StarterPageContent): string {
  const about = mediaContext(content);
  const desc = (content.description || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const tone = content.intake?.finish?.tone ? `brand tone: ${content.intake.finish.tone}` : '';
  return [`${content.siteTitle}`, desc, about, tone].filter(Boolean).join(' - ').slice(0, 480);
}

export interface PromptRequest {
  slot: ImageSlot;
  /** The customer's own idea for this picture, already cleaned. */
  idea?: string | null;
  /** A subject taken from the page (a card or gallery title). */
  subject?: string;
  /** Which picture of a set this is (0-based), so a set has different angles. */
  index?: number;
  total?: number;
}

/** Different kinds of shot, so the pictures of a set show different things and not the same scene four times. */
const SHOTS = [
  'the front of the business or its entrance, seen from outside, wide shot',
  'a close-up of the main product or service itself, shallow depth of field',
  'a friendly person at work, candid, mid shot, looking at what they are doing',
  'a detail of the inside or the workspace, with interesting textures',
  'a happy customer enjoying the result, natural and unposed',
  'an overhead flat-lay of the tools, ingredients or products arranged neatly',
];
/** A short name for each kind of shot, used for the picture's description and caption. */
const SHOT_LABELS = ['Our shop front', 'Up close', 'At work', 'A look inside', 'Happy customers', 'Laid out with care'];
const LIGHTS = ['soft morning light', 'warm golden-hour light', 'bright clear daylight', 'cosy warm evening light', 'soft window light', 'crisp neutral daylight'];
/** Words that are a block's name, not something to draw. */
const GENERIC_TITLE = /^(gallery|our (photos|gallery|work)|photos?|pictures?|images?|portfolio|highlights?)$/i;

/** What one picture of a set should show: the page's own services first, then a different kind of shot each time. */
export function shotFor(content: StarterPageContent, idx: number, idea: string | null): string {
  const things = content.sections
    .filter((s) => (!s.kind || s.kind === 'card' || s.kind === 'image_card') && s.title.trim() && !GENERIC_TITLE.test(s.title.trim()))
    .map((s) => `${s.title.trim()}${s.body.trim() ? `: ${s.body.trim().slice(0, 90)}` : ''}`);
  const shot = SHOTS[idx % SHOTS.length]!;
  if (idea) return `${idea} (${shot})`;
  const own = things[idx];
  return own ? `${own} (${shot})` : shot;
}

/** A short, true name for picture `idx` of a set: the page's own item it shows, else the kind of shot. */
export function shotLabel(content: StarterPageContent, idx: number): string {
  const own = content.sections.filter((s) => (!s.kind || s.kind === 'card' || s.kind === 'image_card') && s.title.trim() && !GENERIC_TITLE.test(s.title.trim()))[idx];
  return (own ? own.title.trim() : SHOT_LABELS[idx % SHOT_LABELS.length]!).slice(0, 40);
}

export function buildImagePrompt(content: StarterPageContent, req: PromptRequest): { prompt: string; aspect: ImageAspect; alt: string } {
  const look = lookWords(content);
  const biz = businessWords(content);
  const idx = req.index ?? 0;
  const total = req.total ?? 1;
  const set = total > 1;
  if (req.slot === 'background') {
    return {
      aspect: '16:9',
      alt: '',
      prompt: `A soft, low-contrast abstract background image for a website: ${req.idea ?? 'subtle gradients and gentle shapes'}. Style: ${look}. Large calm areas so text placed over it stays readable. ${NO_TEXT}`,
    };
  }
  const subject = set && req.slot === 'gallery' ? shotFor(content, idx, req.idea ?? null) : req.idea ?? (req.subject && !GENERIC_TITLE.test(req.subject) && !/^welcome\b/i.test(req.subject) ? req.subject : `a real, typical moment at ${content.siteTitle}${(content.description || mediaContext(content)).trim() ? ` (${(content.description || mediaContext(content)).replace(/\s+/g, ' ').trim().slice(0, 140)})` : ''}`);
  const light = set ? ` Lighting: ${LIGHTS[idx % LIGHTS.length]}.` : '';
  const different = set
    ? ` This is picture ${idx + 1} of ${total} in one gallery: it must show a clearly different subject, place and composition from the others, so do not repeat the same scene.`
    : '';
  const shape: ImageAspect = req.slot === 'hero' ? '16:9' : '4:3';
  const role =
    req.slot === 'hero'
      ? 'the main banner picture at the top of a website home page, wide composition with the subject on one side and calm, uncluttered space on the other for a headline'
      : req.slot === 'gallery'
        ? 'one photo in a website gallery'
        : 'a picture for a website card';
  const must = req.idea ? `The picture must clearly show: ${subject}. ` : `Subject: ${subject}. `;
  return {
    aspect: shape,
    // A set gets a different description for each picture ("Up close - our bakery, breads and pastries"), whose first part doubles as its caption.
    alt: set && req.slot === 'gallery'
      ? cleanAlt(req.idea ? `${shotLabel(content, idx)} - ${req.idea}` : shotLabel(content, idx), content.siteTitle)
      : cleanAlt(subject.replace(/\s*\([^)]*\)\s*$/, ''), content.siteTitle),
    prompt:
      `A striking, high quality image for ${role}. ${must}` +
      `The business it is for: ${biz}. Look and feel: ${look}.${light}${different} ` +
      `${designedStyle(content, req.idea)} ${NO_TEXT}`,
  };
}

// ----------------------------------------------------------------------------- filling a page

export interface AiImageResult {
  content: StarterPageContent;
  /** Pictures that were drawn. */
  made: number;
  /** Pictures asked for that could not be drawn. */
  failed: number;
}

async function draw(
  drawer: ImageDrawer,
  content: StarterPageContent,
  req: PromptRequest,
): Promise<DrawnImage | null> {
  const { prompt, aspect, alt } = buildImagePrompt(content, req);
  const raw = await drawer({ prompt, aspect });
  if (!raw) return null;
  try {
    const dataUrl = await shrinkToDataUrl(raw, aspect);
    return dataUrl ? { dataUrl, alt } : null;
  } catch {
    return null;
  }
}

export { draw as drawOne };

/** How many pictures filling this page would draw, so the daily allowance can be checked first. */
export function planCount(content: StarterPageContent, scope: Set<ImageSlot>, max: number): number {
  let n = 0;
  if (scope.has('hero') && !content.mediaDataUrl && content.layout?.hero !== 'minimal') n += 1;
  if (scope.has('background') && !content.backgroundImageDataUrl) n += 1;
  const pageSections = [content.sections, ...(content.pages ?? []).map((p) => p.sections)];
  for (const secs of pageSections) {
    for (const s of secs) {
      if (scope.has('gallery') && s.kind === 'gallery') n += Math.max(0, 4 - (s.galleryImages?.length ?? 0));
      if (scope.has('card') && s.kind === 'image_card' && !s.imageDataUrl) n += 1;
    }
  }
  return Math.min(n, max);
}

type Job =
  | { t: 'hero' }
  | { t: 'background' }
  | { t: 'gallery'; page: number; sec: number; k: number; total: number; have: number }
  | { t: 'card'; page: number; sec: number };

/** Runs `fn` over `items` with at most `limit` at once, keeping the order of the results. */
async function pool<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Draws pictures for the empty picture slots of the home page and its other pages, up to `max`. Never replaces a
 * picture the customer already has. Returns the same content when nothing could be drawn.
 */
export async function fillAiImages(
  content: StarterPageContent,
  drawer: ImageDrawer,
  opts: { scope: Set<ImageSlot>; max: number; idea?: string | null; parallel?: number },
): Promise<AiImageResult> {
  const jobs: Job[] = [];
  if (opts.scope.has('hero') && !content.mediaDataUrl && content.layout?.hero !== 'minimal') jobs.push({ t: 'hero' });
  if (opts.scope.has('background') && !content.backgroundImageDataUrl) jobs.push({ t: 'background' });
  const pageSections = [content.sections, ...(content.pages ?? []).map((p) => p.sections)];
  pageSections.forEach((secs, page) => {
    secs.forEach((s, sec) => {
      if (opts.scope.has('gallery') && s.kind === 'gallery') {
        const have = s.galleryImages?.length ?? 0;
        for (let k = 0; k < 4 - have; k++) jobs.push({ t: 'gallery', page, sec, k: have + k, total: 4, have });
      } else if (opts.scope.has('card') && s.kind === 'image_card' && !s.imageDataUrl) jobs.push({ t: 'card', page, sec });
    });
  });
  const todo = jobs.slice(0, Math.max(0, opts.max));
  const secAt = (page: number, sec: number) => pageSections[page]![sec]!;
  const results = await pool(todo, opts.parallel ?? 3, (j) => {
    const idea = opts.idea ?? null;
    if (j.t === 'hero') return draw(drawer, content, { slot: 'hero', idea, subject: content.headline });
    if (j.t === 'background') return draw(drawer, content, { slot: 'background', idea });
    if (j.t === 'gallery') return draw(drawer, content, { slot: 'gallery', idea, subject: secAt(j.page, j.sec).title, index: j.k, total: j.total });
    const c = secAt(j.page, j.sec);
    return draw(drawer, content, { slot: 'card', idea, subject: `${c.title}. ${c.body}`.slice(0, 160) });
  });

  let made = 0;
  let out: StarterPageContent = content;
  const homeSections = [...content.sections];
  const subPages = (content.pages ?? []).map((p) => ({ ...p, sections: [...p.sections] }));
  const sectionsOf = (page: number) => (page === 0 ? homeSections : subPages[page - 1]!.sections);
  todo.forEach((j, n) => {
    const img = results[n];
    if (!img) return;
    made += 1;
    if (j.t === 'hero') out = { ...out, mediaDataUrl: img.dataUrl, mediaAlt: img.alt };
    else if (j.t === 'background') out = { ...out, backgroundImageDataUrl: img.dataUrl };
    else if (j.t === 'gallery') {
      const list = sectionsOf(j.page);
      const cur = list[j.sec]!;
      list[j.sec] = { ...cur, galleryImages: [...(cur.galleryImages ?? []), { imageDataUrl: img.dataUrl, alt: img.alt }].slice(0, 4) };
    } else {
      const list = sectionsOf(j.page);
      list[j.sec] = { ...list[j.sec]!, imageDataUrl: img.dataUrl, imageAlt: img.alt };
    }
  });
  if (made === 0) return { content, made: 0, failed: todo.length };
  out = { ...out, sections: homeSections, ...(subPages.length ? { pages: subPages } : {}) };
  return { content: out, made, failed: todo.length - made };
}

// ----------------------------------------------------------------------------- chat requests

export interface AiImageRequest {
  /** What to draw for: one slot, or every empty slot on the site. */
  target: ImageSlot | 'site';
  /** The customer's own description, when they gave one. */
  idea: string | null;
  /** True when a picture that is there should be replaced (they asked for a new one). */
  replace: boolean;
  /** A general wish ("add images", "make it look good with photos") rather than a named picture: draw for the empty spots, or add a gallery. */
  vague?: boolean;
}

const IMAGE_NOUN = /\b(image|images|photo|photos|picture|pictures|pic|pics|artwork|illustration|illustrations|visual|visuals)\b/;
const STYLE_ONLY = /\b(bigger|smaller|larger|taller|shorter|wider|narrower|crop|rotate|border|rounded|round|corner|shadow|opacity|overlay|blur|align|center|centre|left|right|full ?width|height|width|size|zoom|position|fit|fill|mobile|desktop|remove|delete|hide)\b/;

/**
 * Whether a chat message asks for a picture to be drawn, and for what. Needs a clear "generate / create / draw / new"
 * wording, so "make the hero image bigger" or "add an image" keep their usual meaning.
 */
export function parseAiImageRequest(instruction: string): AiImageRequest | null {
  const raw = instruction.replace(/\s+/g, ' ').trim();
  const t = raw.toLowerCase();
  if (!t || /\b(logo|favicon|icon|icons)\b/.test(t)) return null;
  if (/\bcaptions?\b/.test(t)) return null;
  // How the pictures are arranged ("2 up and 2 down", "3 per row", "2 columns") is a layout change, not a new picture.
  if (/\b(up and|on top|per row|in a row|each row|every row|columns?|rows?|side by side|\dx\d|grid|layout|arrange|rearrange)\b/.test(t) || /\b(\d|one|two|three|four)\b[^.]{0,25}\b(up|above)\b[^.]{0,30}\b(down|below)\b/.test(t)) return null;
  const hasNoun = IMAGE_NOUN.test(t) || /\b(hero|banner|background)\b/.test(t);
  if (!hasNoun) return null;

  const strongVerb = /\b(generate|create|draw|illustrate|render|paint|regenerate|redo|re-do)\b/.test(t) || /\bmake (me )?(a|an|new|some|another)\b/.test(t) || /\b(new|another|different) (hero |gallery |background |banner )?(image|photo|picture)\b/.test(t) || /\bai\b.{0,30}\b(image|photo|picture|background|hero|banner)/.test(t) || /\btry again\b.{0,30}\b(image|photo|picture)/.test(t);
  const swap = /\b(change|replace|swap|update|set)\b.{0,40}\b(hero|banner|gallery|background|image|photo|picture)s?\b.{0,20}\b(to|with|into)\b\s+(?:a |an |the )?\S/.test(t);
  const vague =
    !/\b(upload|my own|stock|remove|delete|hide|logo|favicon)\b/.test(t) &&
    (/\b(add|include|put|insert|use|get|give|want|need|show)\b[^.]{0,50}\b(images|photos|pictures|pics)\b/.test(t) ||
      /\b(look|looks|looking)\b[^.]{0,30}\b(good|better|nice|real|professional|beautiful|attractive|complete)\b[^.]{0,40}\b(image|images|photo|photos|picture|pictures)\b/.test(t));
  if (!strongVerb && !swap && !vague) return null;
  // "make the picture bigger" and friends are style edits, not new pictures.
  if (!/\b(generate|create|draw|illustrate|render|paint|regenerate)\b/.test(t) && STYLE_ONLY.test(t) && !swap) return null;
  if (swap && !strongVerb && STYLE_ONLY.test(t.replace(/^.*\b(to|with|into)\b/, ''))) return null;
  if (swap && !strongVerb && /\bto\b\s*(the )?(left|right|center|centre|top|bottom|full|fit|fill)\b/.test(t)) return null;

  const explicit = /\b(generate|draw|illustrate|render|paint|regenerate|ai)\b/.test(t);
  // "create an image card" or "make an image block" add a block; only a clear "generate / draw" asks for a picture.
  if (!explicit && (/\b(image|picture|photo)[ -]?cards?\b/.test(t) || /\b(widget|block|section|element)\b/.test(t))) return null;

  const whole = /\b(whole|entire|all|every|each|my)\b.{0,20}\b(site|website|pages?)\b|\b(site|website)\b.{0,12}\b(images|photos|pictures)\b|\ball (the )?(images|photos|pictures)\b|\bevery (empty )?(picture|image|photo)\b/.test(t);
  let target: AiImageRequest['target'];
  if (/\bgallery\b/.test(t)) target = 'gallery';
  else if (/\b(page )?background\b/.test(t) && !/\bhero\b/.test(t)) target = 'background';
  else if (/\b(image|picture|photo)[ -]?cards?\b|\bcards?\b.{0,12}\b(image|picture|photo)\b/.test(t)) target = 'card';
  else if ((whole || (vague && !strongVerb && !swap)) && !/\bhero\b|\bbanner\b/.test(t)) target = 'site';
  else target = 'hero';

  let idea: string | null = null;
  const colon = raw.match(/:\s*(.{3,})$/);
  const word = raw.match(/\b(?:of|showing|shows|featuring|depicting|with|that shows|like|about|to|into)\s+((?:an?|the|some|our|my)?\s*[^,.]{3,})$/i);
  const picked = colon?.[1] ?? word?.[1] ?? null;
  if (picked) {
    const cleaned = picked.replace(/^(?:an? |the )?(?:ai )?(?:generated )?(?:image|photo|picture)s? (?:of |showing |with )/i, '').trim();
    // "for my website" and "for the gallery" are places, not ideas.
    const isPlace = /^(?:an? |the |my |our )?(?:whole |entire )?(?:site|website|pages?|gallery|hero|banner|background|home ?page|cards?)\b/i.test(cleaned) || /^(?:the )?(?:gallery|hero|banner|background)\b/i.test(cleaned);
    if (!isPlace) idea = cleanImageIdea(cleaned);
  }
  const isVague = vague && !strongVerb && !swap;
  return { target, idea, replace: target !== 'site' && !isVague, ...(isVague ? { vague: true } : {}) };
}
