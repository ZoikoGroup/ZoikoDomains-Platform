import { randomBytes } from 'node:crypto';

/**
 * Shareable preview links. A link is a short random code kept in the database: it shows the draft as it is saved
 * when the link is opened, and stops working after the expiry or when the project is deleted or suspended.
 */
export const SHARE_LINK_DAYS = 7;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/** A 10-character code (about 58 bits), unguessable and easy to type or read out. */
export function newShareCode(): string {
  const bytes = randomBytes(10);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

export function shareExpiry(now = Date.now()): Date {
  return new Date(now + SHARE_LINK_DAYS * 86_400_000);
}
