// Facts the AI cannot know. A model asked for a bakery's page will happily write "open Monday to Friday 7 am to 6 pm",
// "10+ years of experience" or a named customer review. Such text is only allowed when the customer gave the fact
// themselves; otherwise the block is marked as sample text, so the customer has to replace it before publishing.

const WEEKDAY = '(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|sday|nesday|rsday|urday)?';

const PATTERNS: RegExp[] = [
  /\b\d{1,2}(?::\d{2})?\s?(?:am|pm|a\.m\.|p\.m\.)/gi, // 7 am, 6:30pm
  /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g, // 18:30
  new RegExp(`\\b${WEEKDAY}\\s*(?:-|–|—|to|through)\\s*${WEEKDAY}\\b`, 'gi'), // Monday-Friday
  new RegExp(`\\b${WEEKDAY}\\s*:?\\s*(?:closed|open)\\b`, 'gi'), // Sunday: Closed
  /[$£€₹]\s?\d[\d,.]*/g, // $40, £2.50
  /\b\d[\d,.]*\s?(?:usd|gbp|eur|inr|dollars|pounds|euros|rupees)\b/gi,
  /\b\d{1,3}\+?\s?(?:years?|yrs)\b/gi, // 10+ years
  /\b\d{1,3}(?:\s?[-–]\s?\d{1,3})?\s?(?:weeks?|months?|business days)\b/gi, // 6-8 weeks, 3 months
  /\bsince\s+(?:19|20)\d{2}\b/gi,
  /\b(?:est\.?|established|founded)\s*(?:in\s*)?(?:19|20)\d{2}\b/gi,
  /\b\d{1,3}(?:\.\d+)?\s?%/g, // 100%, 95 %
  /\b\d[\d,]*\+\s?[a-z]+/gi, // 200+ customers
  /\+?\d[\d\s().-]{7,}\d/g, // phone numbers
  /\b(?:award[- ]winning|awarded|certified|accredited|iso\s?\d{3,5}|#1|number one|best in)\b/gi,
  /\b(?:money[- ]back|lifetime warranty|free delivery|free shipping)\b/gi,
];

const squash = (s: string) => s.toLowerCase().replace(/[\s\u00a0]+/g, ' ').trim();

/** Claims in `text` that the customer did not give (not found in `known`), so the model must have made them up. */
export function inventedClaims(text: string, known: string): string[] {
  const k = squash(known);
  const found = new Set<string>();
  for (const re of PATTERNS) {
    for (const m of text.matchAll(re)) {
      const claim = squash(m[0]);
      if (claim.length >= 2 && !k.includes(claim)) found.add(claim);
    }
  }
  return [...found];
}

/** True when a testimonial names a person the customer never mentioned. */
export function inventedPerson(name: string, known: string): boolean {
  const n = squash(name);
  if (!n || n === 'customer name' || n === 'customer' || n === 'happy customer' || n === 'anonymous') return false;
  return !squash(known).includes(n);
}
