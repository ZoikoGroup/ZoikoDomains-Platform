# Website builder fonts

Self-hosted fonts for sites made with the website builder. Published pages cannot load fonts from other websites
(their security policy blocks it), and loading them from Google would also tell Google about every visitor, so the
files live here and are served from our own addresses.

- **Licence:** every family is under the SIL Open Font Licence 1.1, which allows use and redistribution, including
  self-hosting and embedding in websites. Each family's licence text is in `licenses/`. The files are the unmodified
  Latin woff2 builds published by [Fontsource](https://fontsource.org) (npm `@fontsource/*` and
  `@fontsource-variable/*`). Do not rename a family or edit a font file: some families reserve their names.
- **Coverage:** Latin only (Western European languages). Text in other scripts, for example Hindi or Arabic,
  falls back to the visitor's system fonts. Adding a script means adding a subset file and a `unicode-range`.
- **File names** contain a hash of the content, so a name never changes meaning. Published pages point at these
  names, so **never delete a file that a past version listed**. Add new files instead.
- **Size:** each file must stay under 120 KB, and a preset's two fonts under 100 KB together.

## Changing the set

The list of files is generated, not written by hand.

1. Edit `SPEC` in `scripts/import-fonts.mjs` (one entry per font id, with the Fontsource file names and weights).
2. Download each package into its own empty folder, named by font id, without running scripts:
   `npm pack <package> --ignore-scripts` then `tar -xzf *.tgz` (the files are then in `<id>/package/files`).
3. `node shared/scripts/import-fonts.mjs <that folder>`: rewrites `shared/fonts` and `src/design-font-files.ts`.
4. Add the font to `STARTER_DESIGN_FONTS` in `src/design.ts`, and run the tests (`backend/tests/starter-design.test.ts`
   checks that files, sizes, hashes and licences all match).

The editor preview reads a copy in `frontend/public/zf-fonts`, made by `frontend/scripts/sync-fonts.mjs` before
`dev` and `build`. That copy is not committed.
