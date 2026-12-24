import {
  defaultStarterChrome,
  type StarterChrome,
  type StarterFooterLayout,
  type StarterHeaderLayout,
  type StarterPageContent,
} from '@zoiko/shared';

type HeaderPatch = Partial<StarterChrome['header']>;
type FooterPatch = Partial<StarterChrome['footer']>;

/** The page's header and footer settings, or the starting ones for a page that has none yet. */
export const chromeOf = (draft: StarterPageContent): StarterChrome => draft.chrome ?? defaultStarterChrome(draft.category);

export const withChrome = (draft: StarterPageContent, chrome: StarterChrome): StarterPageContent => ({ ...draft, chrome });

export const patchHeader = (draft: StarterPageContent, patch: HeaderPatch): StarterPageContent =>
  withChrome(draft, { ...chromeOf(draft), header: { ...chromeOf(draft).header, ...patch } });

export const patchFooter = (draft: StarterPageContent, patch: FooterPatch): StarterPageContent =>
  withChrome(draft, { ...chromeOf(draft), footer: { ...chromeOf(draft).footer, ...patch } });

/** Back to the original one-line header and footer. */
export const removeChrome = (draft: StarterPageContent): StarterPageContent => {
  const { chrome: _drop, ...rest } = draft;
  void _drop;
  return rest;
};

export const HEADER_LAYOUT_LABELS: Record<StarterHeaderLayout, string> = { left: 'Menu on the right', center: 'Centred', stacked: 'Stacked' };
export const FOOTER_LAYOUT_LABELS: Record<StarterFooterLayout, string> = { columns: 'Columns', dark: 'Dark columns', simple: 'Simple line' };

/** Colours for the dark footer in the editor canvas; the variables are set on the footer itself. */
export const DARK_FOOTER_CSS = `
.zf-fdark{background:var(--zf-bg)!important;color:var(--zf-mut)!important;border-top-color:transparent!important}
.zf-fdark strong,.zf-fdark h4{color:var(--zf-fg)!important}
.zf-fdark .zf-fbase{border-top-color:var(--zf-line)!important}
`;
