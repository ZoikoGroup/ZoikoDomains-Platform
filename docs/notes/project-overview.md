# Project overview

## What we are building
**Zoiko Domains**: a website and control panel where customers can:
- search and buy domains
- renew (manual or auto-renew) and restore expired domains
- transfer domains in and out
- manage DNS records
- connect a domain to Zoiko Mail (email) or Zoiko Cloud (hosting)

## How it works
- Domains come from a **wholesale registrar** (we are a reseller). Customers only see our platform.
- **DNS** runs on our own system: control plane → hidden primary (signs zones, DNSSEC) → 2 independent public DNS providers.
- The platform is **registrar-neutral**: we can switch or add registrars later, or become our own ICANN-accredited registrar.

## Key rules
- Every domain has a permanent Zoiko ID and a history of which registrar holds it.
- Existing domains always go to their current registrar, with no silent switching.
- Save every request before sending it; on an unclear result, mark it UNKNOWN_OUTCOME and check before retrying.
- No double charges or double registrations. Money is stored in cents.
- Build 1 real registrar adapter + 1 fake adapter for testing.

## Release gates (approximate)
| Gate | When | What |
|---|---|---|
| G0 | Start | Documents and owners ready |
| G1 | | Registrar contract signed and tested |
| Gate A | ~Month 5 | Private beta |
| G2 | | Mail, then Cloud integration |
| Gate B | ~Month 9 | Public launch |
| G3 | | Scale up |
| Gate C | ~Month 13 | Decide on becoming own registrar |
| G4 | Later | Direct registrar pilot |

## Not decided yet
Registrar, DNS providers, countries and domain types, team, budget and start date.
