import type { PricingRoundingMode, TldPricingRuleDto } from '@zoiko/shared';
import type { AvailabilityResult } from '../registrar/types.js';
import type { Store } from '../store/types.js';

const DEFAULT_RULE: TldPricingRuleDto = {
  tld: '*',
  commissionBps: 3000, // 30% default markup
  minMarginMinor: 0,
  roundingMode: 'EXACT',
  active: true,
  updatedAt: new Date(0).toISOString(),
};

export function calculateRetailMinor(
  wholesaleMinor: number,
  rule: Pick<TldPricingRuleDto, 'commissionBps' | 'minMarginMinor' | 'roundingMode'>,
): number {
  const markedUp = Math.round((wholesaleMinor * (10_000 + rule.commissionBps)) / 10_000);
  const withFloor = Math.max(markedUp, wholesaleMinor + rule.minMarginMinor);
  if (rule.roundingMode === 'CEIL_99') {
    const dollars = Math.floor(withFloor / 100);
    const candidate = dollars * 100 + 99;
    return candidate >= withFloor ? candidate : (dollars + 1) * 100 + 99;
  }
  return withFloor;
}

export class PricingService {
  constructor(private readonly store: Store) {}

  async listRules(): Promise<TldPricingRuleDto[]> {
    const rows = await this.store.listPricingRules();
    if (!rows.some((r) => r.tld === '*')) {
      return [DEFAULT_RULE, ...rows];
    }
    return rows;
  }

  async resolveRuleForDomain(domainName: string): Promise<TldPricingRuleDto> {
    const clean = domainName.trim().toLowerCase().replace(/\.$/, '');
    const rules = await this.listRules();
    const byTld = new Map(rules.filter((r) => r.active).map((r) => [r.tld.toLowerCase(), r]));

    // Match longest TLD suffix first (e.g. .co.uk before .uk)
    const parts = clean.split('.');
    for (let i = 1; i < parts.length; i++) {
      const candidate = `.${parts.slice(i).join('.')}`;
      const match = byTld.get(candidate);
      if (match) return match;
    }

    return byTld.get('*') ?? DEFAULT_RULE;
  }

  async upsertRule(input: {
    tld: string;
    commissionBps: number;
    minMarginMinor: number;
    roundingMode: PricingRoundingMode;
    active: boolean;
    updatedBy: string;
  }): Promise<TldPricingRuleDto> {
    const normalized = input.tld === '*' ? '*' : `.${input.tld.trim().toLowerCase().replace(/^\.+/, '')}`;
    return this.store.upsertPricingRule({
      ...input,
      tld: normalized,
    });
  }

  async applyMarkupToAvailability(
    results: AvailabilityResult[],
  ): Promise<
    Array<
      AvailabilityResult & {
        wholesalePurchaseMinor?: number;
        wholesaleRenewalMinor?: number;
        commissionBps?: number;
      }
    >
  > {
    return Promise.all(
      results.map(async (item) => {
        const rule = await this.resolveRuleForDomain(item.domainName);
        const wholesalePurchaseMinor = item.purchasePrice?.amountMinor;
        const wholesaleRenewalMinor = item.renewalPrice?.amountMinor;

        return {
          ...item,
          wholesalePurchaseMinor,
          wholesaleRenewalMinor,
          commissionBps: rule.commissionBps,
          purchasePrice: item.purchasePrice
            ? {
                amountMinor: calculateRetailMinor(item.purchasePrice.amountMinor, rule),
                currency: item.purchasePrice.currency,
              }
            : undefined,
          renewalPrice: item.renewalPrice
            ? {
                amountMinor: calculateRetailMinor(item.renewalPrice.amountMinor, rule),
                currency: item.renewalPrice.currency,
              }
            : undefined,
        };
      }),
    );
  }
}
