import type { ReactNode } from 'react';

/**
 * Zalfie (the website builder) is drawn at 80% of normal size, like zooming the browser to 80%, so the editor
 * fits. Only this section is scaled: the rest of Zoiko Domains is untouched. Full-height areas inside are
 * sized as 125vh so they still reach the bottom of the window once scaled.
 */
export default function WebsiteBuilderLayout({ children }: { children: ReactNode }) {
  return <div data-zalfie-zoom style={{ zoom: 0.8 }}>{children}</div>;
}
