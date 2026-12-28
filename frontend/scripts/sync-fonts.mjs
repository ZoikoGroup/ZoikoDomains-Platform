#!/usr/bin/env node
// Copies the website builder's font files (shared/fonts) into frontend/public/zf-fonts so the editor preview
// loads the very same files a published site does. Runs before `dev` and `build`; the copy is not committed.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FROM = resolve(HERE, '..', '..', 'shared', 'fonts');
const TO = resolve(HERE, '..', 'public', 'zf-fonts');

if (!existsSync(FROM)) {
  console.error(`sync-fonts: ${FROM} not found`);
  process.exit(1);
}
rmSync(TO, { recursive: true, force: true });
mkdirSync(TO, { recursive: true });
let n = 0;
for (const f of readdirSync(FROM)) {
  if (!f.endsWith('.woff2')) continue;
  copyFileSync(join(FROM, f), join(TO, f));
  n++;
}
console.log(`sync-fonts: copied ${n} font files to public/zf-fonts`);
