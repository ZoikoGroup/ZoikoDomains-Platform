# Zalfie builder — intake wizard expansion + `/zalfie` rename (handoff spec)

**Owner to implement:** Sathvika (Zalfie) · **Written by:** Vignesh (with Claude) · **Date:** 2026-12-29

This spec describes an expansion of the Zalfie website-builder's pre-build flow and a route rename. It is written so it can be built independently. It **reuses the design system you already shipped in PR #55** (`StarterDesign`, presets, palette, fonts, `designForNewPage`, `DesignControls`, `ChromeControls`) and must not duplicate or break it.

---

## 1. Goal (what we want)

1. Keep **Step 1** exactly as it is today — the "What kind of site are you building?" category grid.
2. Expand the guided intake from one screen into a **multi-step wizard** that collects far more (all optional, each with a **"Decide for me"** toggle, plus a global "Decide everything for me" per step):
   - **Step 2 — About:** name, location, audience, goal, contact (today's screen).
   - **Step 3 — Your look & brand (NEW):** colours (primary / secondary / accent), **logo upload**, light/dark, corner style, font — or pick one of your existing presets as a fast path.
   - **Step 4 — Content & links (NEW):** services/products (repeatable), tagline, social links, testimonials, gallery images, CTA wording.
   - **Step 5 — Pages & finish (NEW):** which pages to include, contact form on/off, tone of voice → **Build**.
3. Feed everything into the **first generation** so the result is visibly **stunning** (real palette + logo + layout), not a single accent colour.
4. After generation, keep the current **left chat panel + right preview/edit panel** exactly as-is — users refine by chat ("make it warmer") or edit manually.
5. **Rename the route** `website-builder` → `zalfie` (the product is already branded "Zalfie" in the UI).

---

## 2. How it works now (current state)

### Flow
`Step 1 category` → `Step 2 guided questions` → build → **chat + preview editor**.

### Key files
- **Intake schema:** `shared/src/index.ts` — `StarterIntakeSchema` (`version`, `answers[]`, optional `contact{phone,address,hours}`), `STARTER_INTAKE_QUESTIONS` per category, `starterIntakeQuestions()`.
- **Intake form state (pure fns):** `frontend/src/features/builder/intake.ts` — `IntakeFormState`, `setFieldValue`, `toggleDecided`, `decideEverything`, `buildIntake`, `withTypedName`, `nameFromForm`.
- **Intake UI:** `frontend/src/features/builder/IntakeQuestions.tsx` — single "Step 2 of 3" screen. Each question has a "Decide for me" toggle; there's a collapsed contact block and a "Decide everything for me" button.
- **Intake tests:** `backend/tests/starter-intake-form.test.ts` (pure-function tests, no browser).
- **Design system (your PR #55):** `shared/src/design.ts` — `StarterDesignSchema` = `mood` + `scheme`(light/dark) + `radius`(sharp/soft/round) + `fonts{heading,body}` + `palette{primary,secondary,highlight,background,surface}`; `STARTER_DESIGN_PRESETS` (16, with per-category defaults/choices), `STARTER_DESIGN_FONT_IDS`, contrast maths.
- **Generation:** `backend/src/services/starter-page-generator.ts` — `designForNewPage(...)` chooses a design; intake already passes a single **`colorPreference`** (string) into generation. Chat re-theme (colours / fonts / light-dark) already works here.
- **Editor:** `frontend/src/features/builder/WebsiteBuilderWorkspace.tsx` — left tabs `chat | edit | pages`, right live preview. Design editing via `DesignControls`; logo upload via `prepareLogoDataUrl` + `ChromeControls` (header/footer brand); colours via `ColorPopover`. Projects system (projectId, drafts, share links) from PR #55.
- **Routes:** `frontend/src/app/website-builder/page.tsx`, `.../website-builder/editor/page.tsx`, `.../website-builder/layout.tsx`.

### What intake collects today
Only the text answers + optional contact + a single accent `colorPreference`. **No multi-colour palette, no logo, no fonts/mood at the intake stage** — those only exist *after* generation, in the editor.

---

## 3. Target state (after this work)

### Flow
`Step 1 category` → `Step 2 about` → `Step 3 brand` → `Step 4 content` → `Step 5 pages` → **"Designing…"** → chat + preview editor (unchanged).

Every new field is optional. Empty = "decide for me" = you choose at generation. A per-step "Decide everything for me" fills that whole step with "decided".

### The crucial design decision — map onto `StarterDesign`, do NOT invent a parallel system
The brand step must speak **your** vocabulary so it flows straight into `designForNewPage` and your renderer:

| Brand-step input | Maps to |
|---|---|
| Primary colour | `palette.primary` |
| Secondary colour | `palette.secondary` |
| Accent / third colour | `palette.highlight` |
| Light / Dark | `scheme` |
| Corner style | `radius` (sharp/soft/round) |
| Font | `fonts.heading` / `fonts.body` (from `STARTER_DESIGN_FONT_IDS`) |
| "Pick a look" (fast path) | `presetId` (one of `STARTER_DESIGN_PRESETS`) |
| Logo upload | header/footer brand logo (reuse `prepareLogoDataUrl` + chrome) |

`background` and `surface` stay auto-derived (as `designForNewPage` already does). Keep `colorPreference` working as a fallback for anyone who skips the brand step.

---

## 4. Phases (each is self-contained, typechecks green, ships independently)

### Phase 0 — Data contract + state (foundation, no visible change)
- **`shared/src/design.ts` or `index.ts`:** add an **optional** `StarterIntakeBranding` that reuses your types — all fields empty-allowed:
  - `primary`, `secondary`, `highlight`: hex-or-empty (`/^(#[0-9a-fA-F]{6})?$/`).
  - `scheme`: `'' | 'light' | 'dark'`.
  - `radius`: `'' | 'sharp' | 'soft' | 'round'` (reuse `STARTER_DESIGN_RADII`).
  - `headingFont`, `bodyFont`: `'' | StarterDesignFontId`.
  - `presetId`: `'' | StarterDesignPresetId` (fast path).
  - `logoDataUrl`, `faviconDataUrl`: image-or-empty (reuse `isSafeStarterMediaDataUrl`, ≤120 KB).
  - Add `branding: StarterIntakeBrandingSchema.optional()` to `StarterIntakeSchema`.
- **`frontend/src/features/builder/intake.ts`:** add `IntakeBrandingState` + helpers `setBrandingValue`, `toggleBrandingDecided`, fold branding into `buildIntake` (omit when all empty, like `contact`) and `decideEverything`.
- **`backend/tests/starter-intake-form.test.ts`:** add tests mirroring the existing pattern (branding round-trips through `StarterIntakeSchema`; decided/empty → omitted; invalid hex/oversized image rejected).
- **Acceptance:** `cd shared && npx tsc --noEmit`, `cd frontend && npx tsc --noEmit`, and `cd backend && npx vitest run starter-intake-form` all green. No UI change yet.

> Note: a half-started version of this (invented enums) was reverted — start clean from your `StarterDesign` types.

### Phase 1 — Step 3 "Your look & brand" UI
- Convert `IntakeQuestions.tsx` into a sub-stepped wizard (or add a sibling step component). Update the "Step X of N" label (now 5 steps).
- Step 3 content:
  - **"Pick a look"** row: your `STARTER_DESIGN_PRESETS` as selectable swatches (fast path → sets `presetId`).
  - **Customize** (optional, overrides preset): three colour pickers (reuse `ColorPopover`), light/dark toggle, corner style, font pick, **logo dropzone** (reuse `prepareLogoDataUrl`).
  - Each control has "Decide for me"; the step has "Decide everything for me".
  - A small live swatch/preview so colours feel real.
- **Acceptance:** frontend typecheck green; clicking through with everything skipped still reaches Build.

### Phase 2 — Wire brand into generation (the payoff; only backend touch)
- In `starter-page-generator.ts`, have `designForNewPage` (or its caller) consume `intake.branding`:
  - If `presetId` set → start from that preset.
  - Overlay any explicit `primary/secondary/highlight/scheme/radius/fonts`.
  - Leave empty fields to your existing auto-choice (category default).
  - Apply the logo to header/footer chrome.
- Keep `colorPreference` as fallback when `branding` is absent.
- **Guardrail:** do not change chat-retheme or `DesignControls` behaviour — brand step only seeds the *first* build.
- **Acceptance:** add generator tests (branding → expected palette/preset/logo); existing `starter-ai` / `starter-pages` tests stay green.

### Phase 3 — Step 4 "Content & links"
- Repeatable, optional inputs: services/products list, tagline, social links (Instagram/Facebook/LinkedIn/X/TikTok/YouTube), testimonials, gallery images, CTA wording.
- Extend `StarterIntakeSchema` (new optional `content`/`links` groups) + generator consumes them into real sections/footer.
- **Acceptance:** schema + generator tests; typecheck green.

### Phase 4 — Step 5 "Pages & finish" + designing transition
- Choose pages to include (Home/About/Services/Contact/Gallery/Blog), contact form on/off, tone of voice.
- Polish the "Designing your website…" screen (reuse `PreparingProjectScreen`).
- **Acceptance:** generated site respects chosen pages; typecheck green.

### Phase 5 — Customization loop verify (mostly exists)
- Confirm chat ("make it warmer", "change the logo") and manual `DesignControls` edit the new fields. Add any missing edit control. Full `vitest run` + frontend typecheck.

---

## 5. Route rename: `website-builder` → `zalfie`

The product is branded **Zalfie** and `/zalfie/billing` + `/zalfie/pricing` already exist. Move the builder under the same prefix.

- **Move routes:**
  - `frontend/src/app/website-builder/` → `frontend/src/app/zalfie/` (so `page.tsx`, `editor/page.tsx`, `layout.tsx` become `/zalfie`, `/zalfie/editor`). Note `/zalfie/billing` + `/zalfie/pricing` already live there — merge, don't overwrite.
- **Update every link/usage** (10 files, ~17 refs):
  `frontend/src/app/builder/page.tsx`, `app/checkout/page.tsx`, `app/domains/[domainId]/page.tsx`, `app/domains/[domainId]/builder/page.tsx`, `features/builder/FullPreviewPage.tsx`, `features/builder/ProjectOverview.tsx` (5), `features/builder/ProjectsList.tsx` (2), `features/builder/WebsiteBuilderWorkspace.tsx` (3), `features/portal/PortalShell.tsx`, `lib/builder-window.ts`.
  (`grep -rn "website-builder" frontend/src` to find all.)
- **Backwards compatibility:** add a redirect from `/website-builder` (and `/website-builder/editor`) → `/zalfie` so existing links / open tabs / `builder-window.ts` popups don't 404. Preserve query params (`domainId`, `start`, etc.).
- **Check** `lib/builder-window.ts` (window-name + URL it opens) and any backend/share-link URLs that embed `website-builder` (e.g. `app/p/[code]`, `website-preview`), plus email templates if any.
- **Acceptance:** `/zalfie` opens the builder, `/zalfie/editor?domainId=…` works, old `/website-builder*` redirects, no broken links, typecheck green.

> Do the rename as its **own PR**, separate from the wizard phases, to keep review simple.

---

## 6. Guardrails (don't break existing functionality)

- Reuse `StarterDesign`, `StarterPalette`, `STARTER_DESIGN_FONT_IDS`, `STARTER_DESIGN_RADII`, `STARTER_DESIGN_PRESETS` — no parallel enums.
- Don't modify `DesignControls`, `ColorPopover`, `ChromeControls`, the renderer, or the Projects/share-link system beyond additive wiring.
- Keep `colorPreference` and the current single-screen behaviour working when `branding` is empty.
- All new intake fields optional; empty always = "decide for me"; builds must never block on a skipped field.
- Add new tests alongside existing ones; don't weaken `starter-ai` / `starter-pages` / `starter-bands` tests.
- Branding/images stay data-URLs under the existing 120 KB limit and `isSafeStarterMediaDataUrl` validation.

---

## 7. Suggested PR sequence
1. **PR A:** route rename `website-builder` → `/zalfie` + redirect (small, mechanical).
2. **PR B:** Phase 0 (contract + state + tests).
3. **PR C:** Phase 1 (brand step UI).
4. **PR D:** Phase 2 (generation wiring — the visible upgrade).
5. **PR E:** Phase 3.
6. **PR F:** Phase 4 + 5.
