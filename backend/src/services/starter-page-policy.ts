import type { StarterPageContent } from '@zoiko/shared';

/**
 * Screening for starter websites, run before anything is generated or saved and again before
 * publishing. It stops the clearest abuse (illegal content, fake brand pages, pages that ask for
 * passwords or card numbers). It is a first filter, not a guarantee: reports and the admin
 * suspend button cover what it cannot see.
 */

export type PolicyViolation = 'BANNED_CONTENT' | 'BRAND_IMPERSONATION' | 'CREDENTIAL_COLLECTION';

export interface PolicyResult {
  ok: boolean;
  /** The kind of problem, never the matched word, so the list cannot be probed. */
  violation?: PolicyViolation;
}

/** Plain phrases that are never allowed on a hosted page. Kept to unambiguous wording. */
const BANNED_PHRASES = [
  'child porn', 'child pornography', 'csam', 'underage porn', 'child sexual',
  'cvv shop', 'cvv dump', 'cc dump', 'credit card dump', 'fullz', 'carding', 'stolen cards', 'stolen credit cards',
  'hacked accounts', 'hacked paypal', 'buy stolen',
  'fake passport', 'fake passports', 'fake id for sale', 'fake drivers license', 'counterfeit money', 'counterfeit notes',
  'ransomware', 'ddos for hire', 'booter service', 'stresser service', 'keylogger download',
  'hitman for hire', 'contract killer', 'human trafficking',
  'buy cocaine', 'buy heroin', 'buy fentanyl', 'buy meth', 'darknet market',
];

/** Well-known brands that fake pages imitate. */
const PROTECTED_BRANDS = [
  'paypal', 'apple', 'icloud', 'apple id', 'google', 'gmail', 'microsoft', 'outlook', 'office 365', 'office365',
  'amazon', 'netflix', 'facebook', 'instagram', 'whatsapp', 'linkedin', 'twitter', 'tiktok', 'telegram',
  'chase', 'wells fargo', 'bank of america', 'citibank', 'hsbc', 'barclays', 'lloyds', 'natwest', 'santander',
  'american express', 'mastercard', 'stripe', 'coinbase', 'binance', 'metamask',
  'dhl', 'fedex', 'usps', 'royal mail', 'hmrc', 'irs', 'dropbox', 'docusign', 'adobe', 'spotify', 'ebay',
  'godaddy', 'namecheap', 'openprovider',
];

/** Words that turn a brand mention into an imitation: login pages, account recovery, support scams. */
const LURE_PHRASES = [
  'login', 'log in', 'logon', 'sign in', 'signin', 'verify', 'verification', 'password',
  'wallet', 'billing', 'unlock', 'suspended', 'recovery',
  'support', 'helpline', 'customer service', 'customer care', 'refund', 'official', 'authorized', 'authorised',
  'helpdesk', 'help desk', 'claim', 'reward', 'prize',
];

/** Copy that asks visitors for secrets. */
const CREDENTIAL_PHRASES = [
  'enter your password', 'your password', 'card number', 'credit card number', 'cvv', 'cvc', 'security code',
  'social security', 'ssn', 'bank login', 'online banking login', 'seed phrase', 'recovery phrase',
  'private key', 'one time code', 'verification code', 'otp code', 'mother s maiden name', 'pin number',
];

const SUBSTITUTIONS: Record<string, string> = { '0': 'o', '1': 'l', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i', '|': 'l' };

/** Lower-case words with accents, look-alike digits/symbols and spacing tricks removed. */
function tokenize(text: string): string[] {
  const folded = text
    .normalize('NFKD')
    .replace(/[̀-ͯ​-‏⁠﻿­]/g, '') // accents, zero-width and soft hyphen
    .toLowerCase()
    .replace(/[013457@$!|]/g, (c) => SUBSTITUTIONS[c] ?? c) // 'paypa1' -> 'paypal'
    .replace(/[^a-z\s]/g, ' ');
  // "p a y p a l" -> "paypal": join runs of 3 or more single letters. A double space or a new
  // line ends a run, so "b u y  s t o l e n" reads as two words.
  const tokens: string[] = [];
  for (const chunk of folded.split(/\s{2,}|\n/)) {
    const raw = chunk.split(/\s+/).filter(Boolean);
    for (let i = 0; i < raw.length; ) {
      let j = i;
      while (j < raw.length && raw[j]!.length === 1) j++;
      if (j - i >= 3) {
        tokens.push(raw.slice(i, j).join(''));
        i = j;
      } else {
        tokens.push(raw[i]!);
        i++;
      }
    }
  }
  return tokens;
}

/** Phrases are stored as plain text; split them the same way as the page text. */
const phrase = (p: string) => tokenize(p);
const BANNED = BANNED_PHRASES.map(phrase);
const BRANDS = PROTECTED_BRANDS.map(phrase);
const LURES = LURE_PHRASES.map(phrase);
const CREDENTIALS = CREDENTIAL_PHRASES.map(phrase);

/** Start positions where `needle` appears in `tokens`. */
function find(tokens: string[], needle: string[]): number[] {
  const hits: number[] = [];
  for (let i = 0; i + needle.length <= tokens.length; i++) {
    if (needle.every((w, k) => tokens[i + k] === w)) hits.push(i);
  }
  return hits;
}

/** A brand and a lure word within a few words of each other ("verify your paypal account"). */
const NEAR = 4;
function brandWithLure(tokens: string[]): boolean {
  for (const brand of BRANDS) {
    for (const at of find(tokens, brand)) {
      for (const lure of LURES) {
        for (const l of find(tokens, lure)) {
          if (l + lure.length >= at - NEAR && l <= at + brand.length + NEAR) return true;
        }
      }
    }
  }
  return false;
}

function checkTokens(tokens: string[]): PolicyResult {
  if (BANNED.some((p) => find(tokens, p).length > 0)) return { ok: false, violation: 'BANNED_CONTENT' };
  if (brandWithLure(tokens)) return { ok: false, violation: 'BRAND_IMPERSONATION' };
  if (CREDENTIALS.some((p) => find(tokens, p).length > 0)) return { ok: false, violation: 'CREDENTIAL_COLLECTION' };
  return { ok: true };
}

/** The domain name itself ("paypal-login.com"): brand plus lure inside one name. */
function checkDomainName(domainName: string): PolicyResult {
  const label = (domainName.toLowerCase().split('.')[0] ?? '').replace(/[013457@$]/g, (c) => SUBSTITUTIONS[c] ?? c);
  const parts = label.split('-').filter(Boolean);
  const joined = parts.join('');
  const brandsInName = PROTECTED_BRANDS.map((b) => b.replace(/\s+/g, '')).filter((b) =>
    // Short brands only count as a whole word, so "cups-secure" does not match "ups".
    b.length >= 5 ? joined.includes(b) : parts.includes(b),
  );
  if (brandsInName.length === 0) return { ok: true };
  const lures = LURE_PHRASES.map((l) => l.replace(/\s+/g, '')).filter((l) => l.length >= 5 || parts.includes(l));
  const rest = brandsInName.reduce((s, b) => s.split(b).join(' '), joined);
  return lures.some((l) => rest.includes(l)) ? { ok: false, violation: 'BRAND_IMPERSONATION' } : { ok: true };
}

/** Screen loose text (a customer's description or chat instruction) before generating from it. */
export function checkText(texts: Array<string | null | undefined>, domainName?: string): PolicyResult {
  const tokens = tokenize(texts.filter(Boolean).join(' \n '));
  const text = checkTokens(tokens);
  if (!text.ok) return text;
  return domainName ? checkDomainName(domainName) : { ok: true };
}

/** Screen a whole page: every visible text field, and the domain it is going on. */
function collectSectionStrings(sections: StarterPageContent['sections']): (string | null | undefined)[] {
  return sections.flatMap((s) => [
    s.title,
    s.body,
    s.priceLabel,
    s.ctaLabel,
    s.linkUrl,
    ...(s.galleryImages ? s.galleryImages.map((g) => g.caption) : []),
    ...(s.children ? collectSectionStrings(s.children) : []),
  ]);
}

export function checkStarterContent(content: StarterPageContent, domainName?: string): PolicyResult {
  return checkText(
    [
      content.siteTitle, content.headline, content.tagline, content.description, content.ctaLabel,
      content.ctaUrl, content.contactEmail,
      ...collectSectionStrings(content.sections),
      ...(content.pages ?? []).flatMap((p) => [p.title, p.path, p.headline, p.tagline, p.description, ...collectSectionStrings(p.sections)]),
    ],
    domainName,
  );
}

const MESSAGES: Record<PolicyViolation, string> = {
  BANNED_CONTENT: 'This content is not allowed on Zoiko websites. Please change it and try again.',
  BRAND_IMPERSONATION: 'Pages that imitate another company, or offer its login, account or support services, are not allowed. Please change the wording and try again.',
  CREDENTIAL_COLLECTION: 'Pages cannot ask visitors for passwords, card numbers or security codes. Please change the wording and try again.',
};
export const policyMessage = (v: PolicyViolation) => MESSAGES[v];
