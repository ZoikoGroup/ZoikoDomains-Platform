#!/usr/bin/env node
// Imports the website builder's fonts from extracted Fontsource npm packages (all SIL Open Font Licence 1.1).
//
//   mkdir fonts-src && cd fonts-src
//   for each package below:  npm pack <package> --ignore-scripts  &&  tar -xzf *.tgz   (into <id>/)
//   node shared/scripts/import-fonts.mjs <fonts-src>
//
// It copies the Latin woff2 files into shared/fonts with a content hash in the file name (so a published page
// keeps working for ever and browsers can cache each file for a year), copies each licence, and writes
// shared/src/design-font-files.ts. Run it again after changing SPEC; stale files are removed.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SHARED = resolve(HERE, '..');
const OUT = join(SHARED, 'fonts');
const MAX_FILE_BYTES = 120_000;

/** id -> where the files are in the extracted package (package/files/...), and the weights each file covers. */
const SPEC = {
  inter: { faces: [['inter-latin-wght-normal', '100 900']] },
  poppins: { faces: [['poppins-latin-400-normal', '400'], ['poppins-latin-500-normal', '500'], ['poppins-latin-600-normal', '600'], ['poppins-latin-700-normal', '700']] },
  montserrat: { faces: [['montserrat-latin-wght-normal', '100 900']] },
  lato: { faces: [['lato-latin-400-normal', '400'], ['lato-latin-700-normal', '700']] },
  opensans: { faces: [['open-sans-latin-wght-normal', '300 800']] },
  raleway: { faces: [['raleway-latin-wght-normal', '100 900']] },
  nunito: { faces: [['nunito-latin-wght-normal', '200 1000']] },
  dmsans: { faces: [['dm-sans-latin-wght-normal', '100 1000']] },
  worksans: { faces: [['work-sans-latin-wght-normal', '100 900']] },
  playfair: { faces: [['playfair-display-latin-wght-normal', '400 900']] },
  merriweather: { faces: [['merriweather-latin-wght-normal', '300 900']] },
  lora: { faces: [['lora-latin-wght-normal', '400 700']] },
  cormorant: { faces: [['cormorant-garamond-latin-wght-normal', '300 700']] },
  fredoka: { faces: [['fredoka-latin-wght-normal', '300 700']] },
  firacode: { faces: [['fira-code-latin-wght-normal', '300 700']] },
  sourcesans: { faces: [['source-sans-3-latin-wght-normal', '200 900']] },
  rubik: { faces: [['rubik-latin-wght-normal', '300 900']] },
  karla: { faces: [['karla-latin-wght-normal', '200 800']] },
  manrope: { faces: [['manrope-latin-wght-normal', '200 800']] },
  outfit: { faces: [['outfit-latin-wght-normal', '100 900']] },
  spacegrotesk: { faces: [['space-grotesk-latin-wght-normal', '300 700']] },
  jost: { faces: [['jost-latin-wght-normal', '100 900']] },
  quicksand: { faces: [['quicksand-latin-wght-normal', '300 700']] },
  josefin: { faces: [['josefin-sans-latin-wght-normal', '100 700']] },
  crimson: { faces: [['crimson-pro-latin-wght-normal', '200 900']] },
  ebgaramond: { faces: [['eb-garamond-latin-wght-normal', '400 800']] },
  librebaskerville: { faces: [['libre-baskerville-latin-wght-normal', '400 700']] },
  spectral: { faces: [['spectral-latin-400-normal', '400'], ['spectral-latin-700-normal', '700']] },
  // One-weight display faces: the file is declared for 400-900 so the browser never fakes a bold.
  dmserif: { faces: [['dm-serif-display-latin-400-normal', '400 900']] },
  oswald: { faces: [['oswald-latin-wght-normal', '200 700']] },
  bebas: { faces: [['bebas-neue-latin-400-normal', '400 900']] },
  anton: { faces: [['anton-latin-400-normal', '400 900']] },
  abril: { faces: [['abril-fatface-latin-400-normal', '400 900']] },
  pacifico: { faces: [['pacifico-latin-400-normal', '400 900']] },
  dancing: { faces: [['dancing-script-latin-wght-normal', '400 700']] },
  lobster: { faces: [['lobster-latin-400-normal', '400 900']] },
  caveat: { faces: [['caveat-latin-wght-normal', '400 700']] },
  jetbrains: { faces: [['jetbrains-mono-latin-wght-normal', '100 800']] },
  spacemono: { faces: [['space-mono-latin-400-normal', '400'], ['space-mono-latin-700-normal', '700']] },
};

const src = process.argv[2];
if (!src) {
  console.error('Usage: node shared/scripts/import-fonts.mjs <directory with one extracted package per font id>');
  process.exit(1);
}

// Files a published page may already point at are never deleted. A family whose package folder is not given
// keeps the files it already has (read from the generated list), so new fonts can be added without re-downloading the rest.
mkdirSync(join(OUT, 'licenses'), { recursive: true });
const existing = {};
const listFile = join(SHARED, 'src', 'design-font-files.ts');
if (existsSync(listFile)) {
  let cur = null;
  for (const line of readFileSync(listFile, 'utf8').split('\n')) {
    const fam = line.match(/^  (\w+): \[$/);
    if (fam) { cur = fam[1]; existing[cur] = []; continue; }
    const face = line.match(/\{ file: '([^']+)', weight: '([^']+)', bytes: (\d+) \}/);
    if (face && cur) existing[cur].push({ file: face[1], weight: face[2], bytes: Number(face[3]) });
  }
}

const manifest = {};
for (const [id, spec] of Object.entries(SPEC)) {
  const pkg = join(resolve(src), id, 'package');
  if (!existsSync(pkg)) {
    if (!existing[id]) throw new Error(`Missing package folder for ${id}: ${pkg}`);
    manifest[id] = existing[id];
    continue;
  }
  manifest[id] = [];
  for (const [base, weight] of spec.faces) {
    const from = join(pkg, 'files', `${base}.woff2`);
    const data = readFileSync(from);
    if (data.subarray(0, 4).toString('latin1') !== 'wOF2') throw new Error(`${from} is not a woff2 file`);
    if (data.length > MAX_FILE_BYTES) throw new Error(`${from} is ${data.length} bytes (limit ${MAX_FILE_BYTES})`);
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 10);
    const tag = weight.replace(' ', '-');
    const file = `${id}-${tag}.${hash}.woff2`;
    copyFileSync(from, join(OUT, file));
    manifest[id].push({ file, weight, bytes: data.length });
  }
  const licence = join(pkg, 'LICENSE');
  if (!existsSync(licence)) throw new Error(`No licence file for ${id}`);
  copyFileSync(licence, join(OUT, 'licenses', `${id}.OFL.txt`));
}

const lines = [];
lines.push('// GENERATED by shared/scripts/import-fonts.mjs. Do not edit by hand: change SPEC there and run it again.');
lines.push('// Every file is a Latin-subset woff2 under the SIL Open Font Licence 1.1 (see shared/fonts/licenses).');
lines.push('');
lines.push('export interface StarterFontFace {');
lines.push('  /** File name inside shared/fonts. It contains a hash of the content, so it never changes. */');
lines.push('  file: string;');
lines.push('  /** CSS font-weight value: one weight ("400") or a variable range ("100 900"). */');
lines.push('  weight: string;');
lines.push('  bytes: number;');
lines.push('}');
lines.push('');
lines.push('/** The characters these files cover (Latin). Other scripts fall back to the visitor\'s system fonts. */');
lines.push("export const STARTER_FONT_LATIN_RANGE =");
lines.push("  'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';");
lines.push('');
lines.push('export const STARTER_FONT_FILES: Readonly<Record<string, readonly StarterFontFace[]>> = {');
for (const [id, faces] of Object.entries(manifest)) {
  lines.push(`  ${id}: [`);
  for (const f of faces) lines.push(`    { file: '${f.file}', weight: '${f.weight}', bytes: ${f.bytes} },`);
  lines.push('  ],');
}
lines.push('};');
lines.push('');
writeFileSync(join(SHARED, 'src', 'design-font-files.ts'), lines.join('\n'));

let total = 0;
for (const f of readdirSync(OUT)) if (f.endsWith('.woff2')) total += statSync(join(OUT, f)).size;
console.log(`Imported ${Object.keys(manifest).length} families, ${Object.values(manifest).flat().length} files, ${(total / 1024).toFixed(0)} KB.`);
