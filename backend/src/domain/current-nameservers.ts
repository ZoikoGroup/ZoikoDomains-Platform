// The nameservers a domain uses right now (public DNS), so an inbound transfer can keep them.
// Keeping them means the customer's website and email keep working through the transfer;
// moving DNS to Zoiko is a separate, deliberate step.
import { Resolver } from 'node:dns/promises';

export interface CurrentNameserver {
  name: string;
  /** Only for nameservers inside the domain itself (glue), e.g. ns1.example.com for example.com. */
  ip?: string;
}

export type NameserverLookup = (domainName: string) => Promise<CurrentNameserver[] | null>;

const HOST = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

function resolver(timeoutMs: number): Resolver {
  const r = new Resolver({ timeout: timeoutMs, tries: 2 });
  r.setServers(['8.8.8.8', '1.1.1.1']);
  return r;
}

/**
 * Current nameservers from public DNS, or null when they can't be read reliably
 * (unknown domain, fewer than 2 servers, invalid names, or glue that can't be resolved).
 */
export async function lookupCurrentNameservers(domainName: string, timeoutMs = 4000): Promise<CurrentNameserver[] | null> {
  const domain = domainName.toLowerCase().replace(/\.$/, '');
  const dns = resolver(timeoutMs);
  let names: string[];
  try {
    names = await dns.resolveNs(domain);
  } catch {
    return null;
  }
  const clean = [...new Set(names.map((n) => n.toLowerCase().replace(/\.$/, '')))].filter((n) => HOST.test(n)).sort().slice(0, 13);
  if (clean.length < 2) return null;
  const out: CurrentNameserver[] = [];
  for (const name of clean) {
    if (name === domain || name.endsWith(`.${domain}`)) {
      // In-domain nameserver: the registry needs its IP (glue).
      const ip = await dns.resolve4(name).then((a) => a[0]).catch(() => undefined);
      if (!ip) return null;
      out.push({ name, ip });
    } else {
      out.push({ name });
    }
  }
  return out;
}
