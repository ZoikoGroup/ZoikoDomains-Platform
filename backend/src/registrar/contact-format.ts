// Turning a customer's profile into Openprovider contact fields. Pure functions (tested).
//
// Profile phones are stored as "<dial code> <number>", e.g. "+91 9876543210" (auth-service).
// Openprovider wants { country_code: "+91", area_code: "987", subscriber_number: "6543210" };
// area_code must not be empty (verified on the sandbox), so the national number is split.

export interface OpenproviderPhone {
  country_code: string;
  area_code: string;
  subscriber_number: string;
}

/** ITU country calling codes with two digits; 1 and 7 have one digit; all others have three. */
const TWO_DIGIT_CODES = new Set([
  '20', '27', '30', '31', '32', '33', '34', '36', '39', '40', '41', '43', '44', '45', '46', '47', '48', '49',
  '51', '52', '53', '54', '55', '56', '57', '58', '60', '61', '62', '63', '64', '65', '66',
  '81', '82', '84', '86', '90', '91', '92', '93', '94', '95', '98',
]);

/** Split "+<digits>" (no separator) into country code and the rest using the ITU code lengths. */
function splitCompact(digits: string): [string, string] {
  if (digits.startsWith('1') || digits.startsWith('7')) return [digits.slice(0, 1), digits.slice(1)];
  if (TWO_DIGIT_CODES.has(digits.slice(0, 2))) return [digits.slice(0, 2), digits.slice(2)];
  return [digits.slice(0, 3), digits.slice(3)];
}

/** Null when the phone has no "+<country code>" prefix or too few digits. */
export function toOpenproviderPhone(phone: string): OpenproviderPhone | null {
  const raw = (phone ?? '').trim();
  if (!raw.startsWith('+')) return null;
  let code: string;
  let rest: string;
  const separated = /^\+(\d{1,4})[\s.-]+(.+)$/.exec(raw);
  if (separated) {
    code = separated[1]!;
    rest = separated[2]!;
  } else {
    [code, rest] = splitCompact(raw.replace(/\D/g, ''));
  }
  const national = rest.replace(/\D/g, '').replace(/^0+/, '');
  if (national.length < 5) return null;
  const areaLen = national.length >= 8 ? 3 : 2;
  return {
    country_code: `+${code}`,
    area_code: national.slice(0, areaLen),
    subscriber_number: national.slice(areaLen),
  };
}

/**
 * Split a house number off an address line when it has one ("123 Main St" or "Main St 12a").
 * No number found: the whole line is the street and no number is sent (Openprovider allows that).
 */
export function splitStreetNumber(line: string): { street: string; number?: string } {
  const text = (line ?? '').trim().replace(/\s+/g, ' ');
  const leading = /^(\d+[A-Za-z]?(?:[-/]\d+[A-Za-z]?)?)[,\s]+(.+)$/.exec(text);
  if (leading) return { number: leading[1]!, street: leading[2]! };
  const trailing = /^(.+?)[,\s]+(\d+[A-Za-z]?(?:[-/]\d+[A-Za-z]?)?)$/.exec(text);
  if (trailing) return { street: trailing[1]!, number: trailing[2]! };
  return { street: text };
}

