// Which code is running: a fingerprint of the source, plus when this process started.
// The fingerprint needs no help from the deploy pipeline: compute the same value locally
// (`npx tsx src/build-info.ts`) for any checkout and compare it with GET /v1/health.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)); // backend/src
const root = join(here, '..', '..');

function files(dir: string): string[] {
  let out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out = out.concat(files(p));
    else if (/\.(ts|json)$/.test(e.name)) out.push(p);
  }
  return out;
}

export function sourceFingerprint(): string {
  const h = createHash('sha256');
  const all = [...files(here), ...files(join(root, 'shared', 'src'))]
    .map((p) => ({ p, rel: relative(root, p).split('\\').join('/') }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  for (const { p, rel } of all) {
    h.update(rel);
    h.update('\0');
    h.update(readFileSync(p, 'utf8').replace(/\r\n/g, '\n')); // same on Windows and Linux
    h.update('\0');
  }
  return h.digest('hex').slice(0, 12);
}

let cached: { version: string; commit: string | null; startedAt: string } | null = null;
export function buildInfo() {
  if (!cached) {
    let version = 'unknown';
    try {
      version = sourceFingerprint();
    } catch {
      // source not readable: keep "unknown"
    }
    cached = { version, commit: process.env.GIT_COMMIT || null, startedAt: new Date().toISOString() };
  }
  return cached;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(sourceFingerprint());
