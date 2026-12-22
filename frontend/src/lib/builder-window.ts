/**
 * The Website Builder always lives in its own browser window. These helpers
 * recognise links to the editor and open them in that window instead of
 * replacing the page the customer is working on.
 */

function pathOf(href: string): string {
  return href.split(/[?#]/)[0] ?? href;
}

/** True for the editor addresses: /builder and /domains/:id/builder. */
export function isBuilderHref(href: string): boolean {
  const path = pathOf(href);
  return path === '/builder' || /^\/domains\/[^/]+\/builder$/.test(path);
}

/** The address of the Website Builder window for a given editor link, keeping the chosen domain. */
export function builderWindowHref(href: string): string {
  const fromPath = /^\/domains\/([^/]+)\/builder$/.exec(pathOf(href))?.[1];
  const query = href.includes('?') ? href.split('?')[1]!.split('#')[0]! : '';
  const domainId = fromPath ?? new URLSearchParams(query).get('domainId');
  return domainId ? `/website-builder?domainId=${encodeURIComponent(domainId)}` : '/website-builder';
}

export function openBuilderWindow(href: string): void {
  window.open(builderWindowHref(href), '_blank', 'noopener,noreferrer');
}
