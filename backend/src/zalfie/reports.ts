// Finance numbers for Zalfie: revenue by plan and month, how many sites are on, in grace or offline,
// refunds and chargebacks, how many free previews turned into paying customers, and AI spend against revenue.
import type { ZalfieChargeRecord, ZalfieChargeStore } from './billing-store.js';
import type { ZalfieCreditStore } from './credit-store.js';
import type { ZalfieEntitlementStore } from './entitlement-store.js';

export interface ZalfieMonthRow {
  month: string; // YYYY-MM (UTC)
  revenueMinor: number;
  refundedMinor: number;
  netMinor: number;
  payments: number;
  aiSpendMicros: number;
}

export interface ZalfiePlanRow {
  planSku: string;
  term: string;
  revenueMinor: number;
  refundedMinor: number;
  payments: number;
}

export interface ZalfieReport {
  generatedAt: string;
  from: string;
  to: string;
  currencies: string[];
  months: ZalfieMonthRow[];
  byPlan: ZalfiePlanRow[];
  sites: { active: number; grace: number; offline: number; trialsRunning: number };
  refunds: { count: number; amountMinor: number; chargebacks: number };
  conversion: { trialsStarted: number; converted: number; rate: number | null };
  totals: { revenueMinor: number; refundedMinor: number; netMinor: number; aiSpendMicros: number; aiSpendPercentOfRevenue: number | null };
}

const MAX_ROWS = 20000;
const MAX_MONTHS = 24;

const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const isMoneyBack = (c: ZalfieChargeRecord) => c.status === 'REFUNDED' || c.status === 'CHARGEBACK';
const counts = (c: ZalfieChargeRecord) => c.status === 'PAID' || isMoneyBack(c);

export class ZalfieReports {
  private readonly now: () => Date;
  constructor(
    private readonly charges: ZalfieChargeStore,
    private readonly entitlements: ZalfieEntitlementStore,
    private readonly credits: ZalfieCreditStore,
    private readonly opts: { now?: () => Date; graceDays?: number } = {},
  ) {
    this.now = opts.now ?? (() => new Date());
  }

  private window(months: number) {
    const n = Math.min(Math.max(Math.trunc(months) || 6, 1), MAX_MONTHS);
    const now = this.now();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (n - 1), 1));
    const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return { n, from, to, now };
  }

  async build(months = 6): Promise<ZalfieReport> {
    const { n, from, to, now } = this.window(months);
    const rows = (await this.charges.listChargesSince(from, MAX_ROWS)).filter(counts);

    const byMonth = new Map<string, ZalfieMonthRow>();
    for (let i = 0; i < n; i++) {
      const key = monthKey(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1)));
      byMonth.set(key, { month: key, revenueMinor: 0, refundedMinor: 0, netMinor: 0, payments: 0, aiSpendMicros: 0 });
    }
    const plans = new Map<string, ZalfiePlanRow>();
    const currencies = new Set<string>();
    let refundCount = 0, refundAmount = 0, chargebacks = 0;
    for (const c of rows) {
      currencies.add(c.currency);
      const m = byMonth.get(monthKey(new Date(c.paidAt ?? c.createdAt)));
      const p = plans.get(`${c.planSku}|${c.term}`) ?? { planSku: c.planSku, term: c.term, revenueMinor: 0, refundedMinor: 0, payments: 0 };
      if (m) { m.revenueMinor += c.subtotalMinor; m.payments++; }
      p.revenueMinor += c.subtotalMinor; p.payments++;
      if (isMoneyBack(c)) {
        if (m) m.refundedMinor += c.subtotalMinor;
        p.refundedMinor += c.subtotalMinor;
        refundCount++; refundAmount += c.subtotalMinor;
        if (c.status === 'CHARGEBACK') chargebacks++;
      }
      plans.set(`${c.planSku}|${c.term}`, p);
    }
    for (const m of byMonth.values()) {
      const [y = 0, mo = 1] = m.month.split('-').map(Number);
      m.aiSpendMicros = await this.credits.sumVendorCostMicros(new Date(Date.UTC(y, mo - 1, 1)), new Date(Date.UTC(y, mo, 1)), false);
      m.netMinor = m.revenueMinor - m.refundedMinor;
    }

    const grace = (this.opts.graceDays ?? 7) * 24 * 60 * 60 * 1000;
    const sites = { active: 0, grace: 0, offline: 0, trialsRunning: 0 };
    for (const e of await this.entitlements.listPurchaseEntitlements(MAX_ROWS)) {
      const end = e.periodEnd ? Date.parse(e.periodEnd) : null;
      if (e.status === 'lapsed' || end === null) sites.offline++;
      else if (end > now.getTime()) sites.active++;
      else if (now.getTime() < (e.graceUntil ? Date.parse(e.graceUntil) : end + grace)) sites.grace++;
      else sites.offline++;
    }
    const funnel = await this.entitlements.getTrialFunnel(from, to, now);
    sites.trialsRunning = funnel.runningNow;

    const list = [...byMonth.values()];
    const revenue = list.reduce((s, m) => s + m.revenueMinor, 0);
    const refunded = list.reduce((s, m) => s + m.refundedMinor, 0);
    const ai = list.reduce((s, m) => s + m.aiSpendMicros, 0);
    return {
      generatedAt: now.toISOString(),
      from: from.toISOString(),
      to: to.toISOString(),
      currencies: [...currencies].sort(),
      months: list,
      byPlan: [...plans.values()].sort((a, b) => b.revenueMinor - a.revenueMinor),
      sites,
      refunds: { count: refundCount, amountMinor: refundAmount, chargebacks },
      conversion: { trialsStarted: funnel.started, converted: funnel.converted, rate: funnel.started > 0 ? funnel.converted / funnel.started : null },
      totals: {
        revenueMinor: revenue,
        refundedMinor: refunded,
        netMinor: revenue - refunded,
        aiSpendMicros: ai,
        // AI spend is in millionths of a dollar and revenue in cents, so convert both to dollars.
        aiSpendPercentOfRevenue: revenue > 0 ? (ai / 1e6 / (revenue / 100)) * 100 : null,
      },
    };
  }

  /** One line per payment in the window, for Finance to open in a spreadsheet. */
  async csv(months = 6): Promise<string> {
    const { from } = this.window(months);
    const rows = (await this.charges.listChargesSince(from, MAX_ROWS)).filter(counts);
    const head = ['date', 'charge_id', 'tenant_id', 'domain_id', 'plan', 'term', 'kind', 'status', 'net_amount', 'tax', 'currency', 'period_end'];
    const lines = rows.map((c) => [
      (c.paidAt ?? c.createdAt).slice(0, 10), c.chargeId, c.tenantId, c.domainId, c.planSku, c.term, c.kind, c.status,
      (c.subtotalMinor / 100).toFixed(2), (c.taxMinor / 100).toFixed(2), c.currency, c.periodEnd.slice(0, 10),
    ]);
    return [head, ...lines].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
}

/** Quote a value for CSV, and stop a spreadsheet running a value that starts like a formula. */
function csvCell(v: string): string {
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
