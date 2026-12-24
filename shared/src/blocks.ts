// Content blocks that hold several short items in their text: a stats row, a price list and reviews.
// Each line is one item, with parts separated by "|". Anything that does not fit is skipped, never guessed.

export interface StarterStat {
  value: string;
  label: string;
}
export interface StarterPricePill {
  label: string;
  price: string;
  recommended: boolean;
}
export interface StarterReview {
  quote: string;
  name: string;
  /** 1 to 5, or null when none was given. */
  rating: number | null;
}

const lines = (body: string) => body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const parts = (line: string) => line.split('|').map((p) => p.trim());

export const STARTER_STATS_MAX = 4;
export const STARTER_PILLS_MAX = 8;
export const STARTER_REVIEWS_MAX = 3;

export function parseStarterStats(body: string): StarterStat[] {
  const out: StarterStat[] = [];
  for (const line of lines(body)) {
    const [value, label] = parts(line);
    if (value && label && value.length <= 12) out.push({ value, label: label.slice(0, 40) });
    if (out.length === STARTER_STATS_MAX) break;
  }
  return out;
}

/** "Haircut|$25" — a leading "*" marks the recommended option. */
export function parseStarterPills(body: string): StarterPricePill[] {
  const out: StarterPricePill[] = [];
  for (const raw of lines(body)) {
    const recommended = raw.startsWith('*');
    const [label, price] = parts(recommended ? raw.slice(1) : raw);
    if (label && price && price.length <= 16) out.push({ label: label.slice(0, 40), price, recommended });
    if (out.length === STARTER_PILLS_MAX) break;
  }
  return out;
}

/** "Great service!|Jane D.|5" — the rating is optional. */
export function parseStarterReviews(body: string): StarterReview[] {
  const out: StarterReview[] = [];
  for (const line of lines(body)) {
    const [quote, name, rate] = parts(line);
    if (!quote) continue;
    const n = rate ? Number.parseInt(rate, 10) : NaN;
    out.push({ quote: quote.slice(0, 160), name: (name ?? '').slice(0, 40), rating: n >= 1 && n <= 5 ? n : null });
    if (out.length === STARTER_REVIEWS_MAX) break;
  }
  return out;
}

/** Blocks whose text starts as made-up placeholders. */
export const STARTER_SAMPLE_KINDS = ['stats', 'price_pills', 'reviews'] as const;
export const isStarterSampleKind = (kind: string | undefined): boolean => (STARTER_SAMPLE_KINDS as readonly string[]).includes(kind ?? '');

/** Stats and prices can be confirmed with one click. Reviews cannot: they have to be the customer's own, or removed. */
export const isStarterConfirmableKind = (kind: string | undefined): boolean => kind === 'stats' || kind === 'price_pills';

interface SectionLike {
  kind?: string;
  title: string;
  body: string;
  sample?: boolean;
  children?: SectionLike[];
}

export interface StarterSampleBlock {
  path: number[];
  title: string;
  kind: string;
  confirmable: boolean;
}

/** Every block still marked as sample content, wherever it sits on the page. */
export function starterSampleBlocks(sections: ReadonlyArray<SectionLike>, prefix: number[] = []): StarterSampleBlock[] {
  const out: StarterSampleBlock[] = [];
  sections.forEach((s, i) => {
    const path = [...prefix, i];
    if (s.sample) out.push({ path, title: s.title, kind: s.kind ?? 'card', confirmable: isStarterConfirmableKind(s.kind) });
    if (s.children?.length) out.push(...starterSampleBlocks(s.children, path));
  });
  return out;
}

/**
 * Whether an edit makes sample content the customer's own. Stats and prices: any change to the text. Reviews:
 * every review has to be replaced, so changing a word of a made-up review does not make it real.
 */
export function starterEditClearsSample(kind: string | undefined, before: { title: string; body: string }, after: { title: string; body: string }): boolean {
  if (before.title === after.title && before.body === after.body) return false;
  if (kind !== 'reviews') return true;
  const old = new Set(parseStarterReviews(before.body).map((r) => r.quote));
  const next = parseStarterReviews(after.body);
  return next.length > 0 && next.every((r) => !old.has(r.quote));
}

/** The sections without any block still marked as sample content (nested ones included). A box left empty by this stays. */
export function removeStarterSampleBlocks<T extends SectionLike>(sections: ReadonlyArray<T>): T[] {
  return sections
    .filter((s) => !s.sample)
    .map((s) => (s.children?.length ? ({ ...s, children: removeStarterSampleBlocks(s.children) } as T) : s));
}

// ---- Writing the lines back, for editors that show one row per item ----

/** One value on a line: no line breaks and no separator, so a typed "|" can never split an item in two. */
const field = (v: string, max: number) => v.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export function serializeStarterStats(rows: ReadonlyArray<{ value: string; label: string }>): string {
  return rows
    .map((r) => `${field(r.value, 12)}|${field(r.label, 40)}`)
    .filter((l) => l !== '|')
    .slice(0, STARTER_STATS_MAX)
    .join('\n');
}

export function serializeStarterPills(rows: ReadonlyArray<{ label: string; price: string; recommended: boolean }>): string {
  let marked = false;
  return rows
    .map((r) => {
      const star = r.recommended && !marked;
      if (star) marked = true;
      return `${star ? '*' : ''}${field(r.label, 40)}|${field(r.price, 16)}`;
    })
    .filter((l) => l.replace('*', '') !== '|')
    .slice(0, STARTER_PILLS_MAX)
    .join('\n');
}

export function serializeStarterReviews(rows: ReadonlyArray<{ quote: string; name: string; rating: number | null }>): string {
  return rows
    .map((r) => `${field(r.quote, 160)}|${field(r.name, 40)}${r.rating && r.rating >= 1 && r.rating <= 5 ? `|${Math.round(r.rating)}` : ''}`)
    .filter((l) => !l.startsWith('|'))
    .slice(0, STARTER_REVIEWS_MAX)
    .join('\n');
}
