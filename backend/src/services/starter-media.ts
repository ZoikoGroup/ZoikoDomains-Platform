import type { StarterPageContent } from '@zoiko/shared';
import { intakeStrings } from './starter-page-generator.js';

// Photos for a new page. Looks up licensed stock photos (Pexels), checks that the photo's own description
// fits what the picture slot needs, retries with a wider search when it does not, and embeds the result as a
// small picture with alt text. Anything that goes wrong leaves the slot as it was, so a page never fails for a photo.
// No generated pictures yet: they are too large for the embedded size limit.

const API_HOST = 'api.pexels.com';
const IMAGE_HOST = 'images.pexels.com';
/** The most bytes a picture may be, so its data address stays under the 160,000 character limit. */
export const MAX_PHOTO_BYTES = 115_000;
const WIDTHS = [1000, 760, 560, 420];

export interface PhotoSlot {
  id: string;
  /** What the picture is for, in a few words (used for the search and the description check). */
  subject: string;
  orientation: 'landscape' | 'square';
}

export interface FoundPhoto {
  dataUrl: string;
  alt: string;
}

interface PexelsPhoto {
  id: number;
  alt?: string;
  src?: { original?: string };
}

export interface MediaDeps {
  apiKey: string;
  fetchImpl?: typeof fetch;
  /** Time allowed for the whole job, in milliseconds. */
  budgetMs?: number;
  log?: (message: string) => void;
}

const STOP = new Set(['the', 'and', 'for', 'with', 'our', 'your', 'you', 'are', 'from', 'that', 'this', 'about', 'get', 'its', 'into', 'all', 'new', 'best']);
const words = (t: string): string[] =>
  t.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

/** How well a photo's own description fits the slot: the share of subject words found in it (0 to 1). */
export function descriptionFit(subject: string, alt: string): number {
  const need = [...new Set(words(subject))];
  if (!need.length) return 0;
  const have = new Set(words(alt));
  return need.filter((w) => have.has(w)).length / need.length;
}

/** Plain text that is safe as alt text. */
export function cleanAlt(text: string, fallback: string): string {
  const t = text.replace(/[<>\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  return t || fallback.slice(0, 140);
}

const bytesToBase64 = (b: ArrayBuffer): string => Buffer.from(b).toString('base64');

/** Download one photo at the largest width that keeps it small enough. */
async function downloadSmall(original: string, slot: PhotoSlot, f: typeof fetch, deadline: number): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(original);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== IMAGE_HOST) return null;
  for (const w of WIDTHS) {
    if (Date.now() > deadline) return null;
    const h = slot.orientation === 'square' ? w : Math.round(w * 0.66);
    const url = `${u.origin}${u.pathname}?auto=compress&cs=tinysrgb&fit=crop&w=${w}&h=${h}`;
    try {
      const res = await f(url, { signal: AbortSignal.timeout(Math.max(1000, Math.min(8000, deadline - Date.now()))) });
      if (!res.ok) continue;
      const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if (type !== 'image/jpeg' && type !== 'image/png' && type !== 'image/webp') continue;
      const buf = await res.arrayBuffer();
      if (buf.byteLength > MAX_PHOTO_BYTES) continue;
      return `data:${type};base64,${bytesToBase64(buf)}`;
    } catch {
      return null;
    }
  }
  return null;
}

async function search(query: string, slot: PhotoSlot, deps: MediaDeps, f: typeof fetch, deadline: number): Promise<PexelsPhoto[]> {
  const url = new URL(`https://${API_HOST}/v1/search`);
  url.searchParams.set('query', query.slice(0, 120));
  url.searchParams.set('per_page', '10');
  url.searchParams.set('orientation', slot.orientation);
  try {
    const res = await f(url, {
      headers: { Authorization: deps.apiKey },
      signal: AbortSignal.timeout(Math.max(1000, Math.min(6000, deadline - Date.now()))),
    });
    if (!res.ok) return [];
    const body = (await res.json()) as { photos?: PexelsPhoto[] };
    return Array.isArray(body.photos) ? body.photos : [];
  } catch {
    return [];
  }
}

/**
 * Finds a photo for one slot. The first search uses the subject and the business; if no photo's description fits,
 * it tries the business alone, then takes the best available. Returns null if nothing usable was found.
 */
export async function findPhoto(slot: PhotoSlot, context: string, deps: MediaDeps, deadline: number, used: Set<number>): Promise<FoundPhoto | null> {
  const f = deps.fetchImpl ?? fetch;
  const attempts = [`${slot.subject} ${context}`.trim(), context || slot.subject];
  let best: { photo: PexelsPhoto; fit: number } | null = null;
  for (const q of attempts) {
    if (Date.now() > deadline) break;
    const photos = (await search(q, slot, deps, f, deadline)).filter((p) => !used.has(p.id) && p.src?.original);
    for (const photo of photos) {
      const fit = descriptionFit(`${slot.subject} ${context}`, photo.alt ?? '');
      if (!best || fit > best.fit) best = { photo, fit };
    }
    if (best && best.fit >= 0.34) break;
  }
  if (!best) return null;
  const data = await downloadSmall(best.photo.src!.original!, slot, f, deadline);
  if (!data) return null;
  used.add(best.photo.id);
  return { dataUrl: data, alt: cleanAlt(best.photo.alt ?? '', slot.subject) };
}

/**
 * Fills the empty picture slots of a gallery with stock photos. Pictures already in the gallery stay. The search
 * uses what the customer asked for, else the gallery's title, together with what the page is about.
 */
export async function fillGalleryPhotos(content: StarterPageContent, deps: MediaDeps, hint = ''): Promise<StarterPageContent> {
  const deadline = Date.now() + (deps.budgetMs ?? 15_000);
  const context = mediaContext(content);
  const used = new Set<number>();
  const subjectWords = words(hint.replace(/\b(gallery|section|images?|photos?|pictures?|generate|add|related|fill|put|insert|please|there|are|our)\b/gi, ' ')).slice(0, 5).join(' ');
  const sections = [...content.sections];
  let changed = false;
  try {
    const hinted = sections.findIndex((s) => s.kind === 'gallery' && words(s.title).some((w) => words(hint).includes(w)));
    const target = hinted >= 0 ? hinted : sections.findIndex((s) => s.kind === 'gallery');
    const g = sections[target];
    if (!g) return content;
    const want = Math.min(4, Math.max(2, g.galleryColumns ?? 3));
    const images = [...(g.galleryImages ?? [])];
    for (let i = images.length; i < want && Date.now() < deadline; i++) {
      const subject = `${subjectWords || g.title} ${i === 0 ? '' : ['fresh', 'close up', 'shop'][i - 1] ?? ''}`.trim();
      const photo = await findPhoto({ id: `g${i}`, subject, orientation: 'landscape' }, context, deps, deadline, used);
      if (photo) images.push({ imageDataUrl: photo.dataUrl, alt: photo.alt });
    }
    if (images.length > (g.galleryImages?.length ?? 0)) {
      sections[target] = { ...g, galleryImages: images };
      changed = true;
    }
  } catch (err) {
    deps.log?.(`Gallery photos skipped: ${(err as Error).message}`);
  }
  return changed ? { ...content, sections } : content;
}

const CATEGORY_WORDS: Record<string, string> = {
  business: 'small business team',
  store: 'shop products',
  portfolio: 'creative studio work',
  blog: 'writing desk',
  coming_soon: 'workspace',
  agency: 'creative agency team',
  restaurant: 'restaurant food',
  healthcare: 'clinic care',
  education: 'classroom learning',
};

/** What the page is about, in a few search words, from the customer's own answers. */
export function mediaContext(content: StarterPageContent): string {
  const fromIntake = intakeStrings(content.intake).join(' ');
  const base = fromIntake.trim() ? fromIntake : `${CATEGORY_WORDS[content.category] ?? ''} ${content.siteTitle}`;
  return words(base).slice(0, 8).join(' ');
}

/**
 * Fills the empty picture slots of a brand-new page: the main picture, and any picture card without a picture.
 * Never replaces a picture that is already there. Returns the same content when nothing could be added.
 */
export async function fillStarterPhotos(content: StarterPageContent, deps: MediaDeps): Promise<StarterPageContent> {
  const deadline = Date.now() + (deps.budgetMs ?? 12_000);
  const context = mediaContext(content);
  const used = new Set<number>();
  let out = content;
  try {
    if (!content.mediaDataUrl && content.layout?.hero !== 'minimal') {
      const photo = await findPhoto({ id: 'hero', subject: content.headline || content.siteTitle, orientation: 'landscape' }, context, deps, deadline, used);
      if (photo) out = { ...out, mediaDataUrl: photo.dataUrl, mediaAlt: photo.alt };
    }
    const sections = [...out.sections];
    let changed = false;
    for (let i = 0; i < sections.length; i++) {
      const s = sections[i];
      if (!s) continue;
      if (s.kind !== 'image_card' || s.imageDataUrl || Date.now() > deadline) continue;
      const photo = await findPhoto({ id: `s${i}`, subject: s.title, orientation: 'landscape' }, context, deps, deadline, used);
      if (photo) {
        sections[i] = { ...s, imageDataUrl: photo.dataUrl, imageAlt: photo.alt };
        changed = true;
      }
    }
    if (changed) out = { ...out, sections };
  } catch (err) {
    deps.log?.(`Stock photos skipped: ${(err as Error).message}`);
  }
  return out;
}
