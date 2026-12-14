'use client';

import type { AddonKey } from '@zoiko/shared';

export interface DomainCartItem {
  domainName: string;
  displayName?: string;
  unitPriceMinor: number;
  currency: string;
  years: number;
  premium: boolean;
  autoRenew: boolean;
  /** Optional add-on services chosen in the cart (priced server-side at quote time). */
  selectedAddons?: AddonKey[];
}

const STORAGE_KEY = 'zoiko_domain_cart_v1';
const AUTORENEW_DEFAULT_MIGRATED_KEY = 'zoiko_domain_cart_autorenew_default_v1';
const CART_EVENT = 'zoiko:cart-updated';

function readStorage(): DomainCartItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items = parsed as DomainCartItem[];
    if (!window.localStorage.getItem(AUTORENEW_DEFAULT_MIGRATED_KEY)) {
      const migrated = items.map((item) => ({ ...item, autoRenew: true }));
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
      window.localStorage.setItem(AUTORENEW_DEFAULT_MIGRATED_KEY, '1');
      return migrated;
    }
    return items;
  } catch {
    return [];
  }
}

function writeStorage(items: DomainCartItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent(CART_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCartItems(): DomainCartItem[] {
  return readStorage();
}

export function addToCart(item: DomainCartItem): DomainCartItem[] {
  const items = readStorage();
  const key = item.domainName.toLowerCase();
  if (items.some((x) => x.domainName.toLowerCase() === key)) {
    return items;
  }
  const next = [...items, item];
  writeStorage(next);
  return next;
}

export function removeFromCart(domainName: string): DomainCartItem[] {
  const key = domainName.toLowerCase();
  if (getCartEmail()?.domainName.toLowerCase() === key) setCartEmail(null);
  const next = readStorage().filter((x) => x.domainName.toLowerCase() !== key);
  writeStorage(next);
  return next;
}

export function updateCartItem(
  domainName: string,
  patch: Partial<Pick<DomainCartItem, 'years' | 'autoRenew' | 'selectedAddons'>>,
): DomainCartItem[] {
  const key = domainName.toLowerCase();
  const next = readStorage().map((x) =>
    x.domainName.toLowerCase() === key ? { ...x, ...patch } : x,
  );
  writeStorage(next);
  return next;
}

export function clearCartDomains(domainNames?: string[]): DomainCartItem[] {
  if (!domainNames) {
    writeStorage([]);
    return [];
  }
  const drop = new Set(domainNames.map((n) => n.toLowerCase()));
  const next = readStorage().filter((x) => !drop.has(x.domainName.toLowerCase()));
  writeStorage(next);
  return next;
}

export function subscribeCart(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === EMAIL_KEY) listener();
  };
  const onCustom = () => listener();
  window.addEventListener('storage', onStorage);
  window.addEventListener(CART_EVENT, onCustom);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CART_EVENT, onCustom);
  };
}

/**
 * Cart estimate per currency. `addonPrices` maps add-on key to retail (USD); the binding
 * price is always the server quote created at checkout.
 */
export function summarizeCartByCurrency(
  items: DomainCartItem[],
  addonPrices: Partial<Record<AddonKey, number>> = {},
): Array<{ currency: string; totalMinor: number }> {
  const byCurrency = new Map<string, number>();
  for (const item of items) {
    const addons = (item.selectedAddons ?? []).reduce((sum, k) => sum + (addonPrices[k] ?? 0), 0);
    const subtotal = item.unitPriceMinor * item.years + addons;
    byCurrency.set(item.currency, (byCurrency.get(item.currency) ?? 0) + subtotal);
  }
  return [...byCurrency.entries()].map(([currency, totalMinor]) => ({ currency, totalMinor }));
}

// ---------------------------------------------------------------------------
// Zoiko Mail chosen in the cart (bought in the same checkout, charged to the same card)
// ---------------------------------------------------------------------------

export interface CartEmailSelection {
  /** Domain the mailboxes are for (email is turned on for it after registration). */
  domainName: string;
  planCode: string;
  seats: number;
  interval: 'MONTH' | 'YEAR';
}

const EMAIL_KEY = 'zoiko_cart_email_v1';

export function getCartEmail(): CartEmailSelection | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(EMAIL_KEY);
    return raw ? (JSON.parse(raw) as CartEmailSelection) : null;
  } catch {
    return null;
  }
}

export function setCartEmail(selection: CartEmailSelection | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (selection) window.localStorage.setItem(EMAIL_KEY, JSON.stringify(selection));
    else window.localStorage.removeItem(EMAIL_KEY);
    window.dispatchEvent(new CustomEvent(CART_EVENT));
  } catch {
    // Ignore storage errors
  }
}
