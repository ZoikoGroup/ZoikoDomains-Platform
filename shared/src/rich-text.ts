/**
 * Colour in the middle of a text: a word wrapped as {#rrggbb|word}. The marker is plain text, so it stays inside
 * every text limit and is turned into a coloured span only when the page is drawn (never raw HTML).
 */
export interface ColoredPart {
  text: string;
  color?: string;
}

const MARK = /\{(#[0-9a-fA-F]{6})\|([^{}|]{1,80})\}/g;

/** Splits a text into plain and coloured parts. Anything that is not a well-formed marker stays as plain text. */
export function parseColoredText(input: string): ColoredPart[] {
  const out: ColoredPart[] = [];
  let last = 0;
  for (const m of input.matchAll(MARK)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: input.slice(last, at) });
    out.push({ text: m[2]!, color: m[1]!.toLowerCase() });
    last = at + m[0].length;
  }
  if (last < input.length) out.push({ text: input.slice(last) });
  return out;
}

/** The text without its colour markers (for page titles, search text and the like). */
export function stripColorMarks(input: string): string {
  return parseColoredText(input)
    .map((p) => p.text)
    .join('');
}

/** Writes parts back as one text, merging neighbours of the same colour. */
export function joinColoredParts(parts: ColoredPart[]): string {
  const merged: ColoredPart[] = [];
  for (const p of parts) {
    if (!p.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.color === p.color) prev.text += p.text;
    else merged.push({ ...p });
  }
  return merged
    .map((p) => {
      if (!p.color) return p.text;
      const clean = p.text.replace(/[{}|]/g, '');
      const chunks = clean.match(/[\s\S]{1,80}/g) ?? [];
      return chunks.map((c) => `{${p.color}|${c}}`).join('');
    })
    .join('');
}

/** Cuts a text to a length without ever cutting through a colour marker (a cut marker would show as raw text). */
export function clipColoredText(input: string, max: number): string {
  if (input.length <= max) return input;
  let out = '';
  for (const p of parseColoredText(input)) {
    const piece = p.color ? `{${p.color}|${p.text}}` : p.text;
    if (out.length + piece.length <= max) {
      out += piece;
      continue;
    }
    if (!p.color) out += p.text.slice(0, max - out.length);
    break;
  }
  return out;
}
