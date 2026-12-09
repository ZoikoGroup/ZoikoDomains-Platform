import { z } from 'zod';

/**
 * Per-type checks for DNS record values. Every record change (manual, bulk, templates,
 * forwarding) goes through DomainDnsService, which calls this, so a record that would break
 * the zone or the registrar request is refused with a clear message instead.
 */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
// A target host name: labels of letters, digits, '-' or '_', at least one dot, optional trailing dot.
const TARGET_HOST = /^(?=.{1,254}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i;

export function dnsRecordProblem(type: string, name: string, value: string): string | null {
  if (CONTROL_CHARS.test(value)) return 'Record value cannot contain line breaks or control characters';
  switch (type) {
    case 'A':
      return z.ipv4().safeParse(value).success ? null : 'An A record needs an IPv4 address (e.g. 203.0.113.10)';
    case 'AAAA':
      return z.ipv6().safeParse(value).success ? null : 'An AAAA record needs an IPv6 address (e.g. 2001:db8::1)';
    case 'CNAME':
      if (name === '@') return 'A CNAME cannot be used on the domain itself (@). Use an A record instead';
      return TARGET_HOST.test(value) ? null : 'A CNAME needs a host name to point to (e.g. target.example.com)';
    case 'MX':
    case 'NS':
      return TARGET_HOST.test(value) ? null : `An ${type} record needs a host name (e.g. mail.example.com)`;
    default:
      return null; // TXT, SRV, CAA: free text, already length-limited and free of control characters
  }
}
