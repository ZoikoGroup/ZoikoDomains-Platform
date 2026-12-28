import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STARTER_FONT_FILE_NAMES } from '@zoiko/shared';

// Self-hosted font files for starter websites. Only names on the allow-list are ever read.
const FONT_DIR = fileURLToPath(new URL('../../../shared/fonts/', import.meta.url));

const cache = new Map<string, Buffer>();
const dataUrlCache = new Map<string, string>();

export function isStarterFontFile(file: string): boolean {
  return STARTER_FONT_FILE_NAMES.has(file);
}

export async function readStarterFont(file: string): Promise<Buffer | null> {
  if (!isStarterFontFile(file)) return null;
  const hit = cache.get(file);
  if (hit) return hit;
  try {
    const buf = await readFile(FONT_DIR + file);
    cache.set(file, buf);
    return buf;
  } catch {
    return null;
  }
}

/** Embeds a font in a page (used by the self-contained export download). */
export function starterFontDataUrl(file: string): string {
  if (!isStarterFontFile(file)) return '';
  const hit = dataUrlCache.get(file);
  if (hit) return hit;
  try {
    const url = `data:font/woff2;base64,${readFileSync(FONT_DIR + file).toString('base64')}`;
    dataUrlCache.set(file, url);
    return url;
  } catch {
    return '';
  }
}
