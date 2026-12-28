import type {
  AddonCatalogItemDto,
  AddonKey,
  AddonPricingRuleDto,
  PricingRoundingMode,
  QuoteAddonLineDto,
  TldPricingRuleDto,
  UpdateAddonPricingRuleInput,
} from '@zoiko/shared';
import type { AddonPricingRuleRecord } from '../domain/addons.js';
import { ProblemError } from './errors.js';
import type { AvailabilityResult } from '../registrar/types.js';
import type { Store } from '../store/types.js';

const DEFAULT_RULE: TldPricingRuleDto = {
  tld: '*',
  commissionBps: 3000, // 30% default markup
  minMarginMinor: 0,
  transferPriceMinor: null,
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

/**
 * Margin protection formula from Global TLD Price Book V2.0:
 * $1.70/yr (170 minor) operating reserve + 2.9% + $0.30 (30 minor) Stripe fee.
 */
export function calculateMaxWholesaleMinor(retailMinor: number, years = 1): number {
  const stripeFeeMinor = Math.round(retailMinor * 0.029) + 30;
  const reserveMinor = 170 * Math.max(1, years);
  return Math.max(0, retailMinor - stripeFeeMinor - reserveMinor);
}

export function isBelowMarginFloor(
  wholesaleMinor: number,
  retailMinor: number,
  years = 1,
): boolean {
  return wholesaleMinor > calculateMaxWholesaleMinor(retailMinor, years);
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
    transferPriceMinor?: number | null;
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

  // ------------------------------------------------------------ add-on services

  /** Admin view: every rule with its computed retail price and margin. */
  async listAddonRules(): Promise<AddonPricingRuleDto[]> {
    return (await this.store.listAddonPricingRules()).map(toAddonRuleDto);
  }

  /** Public catalog: active add-ons, retail price only. */
  async listAddonCatalog(): Promise<AddonCatalogItemDto[]> {
    return (await this.store.listAddonPricingRules())
      .filter((r) => r.active)
      .map((r) => ({
        addonKey: r.addonKey,
        displayName: r.displayName,
        description: r.description,
        category: r.category,
        retailMinor: calculateRetailMinor(r.wholesaleMinor, r),
        currency: r.currency,
      }));
  }

  /**
   * Price the selected add-ons for a quote in `currency`. Unknown, inactive or
   * other-currency add-ons are rejected so the customer is never charged for something
   * that cannot be provisioned.
   */
  async priceAddons(keys: AddonKey[], currency: string): Promise<{ lines: QuoteAddonLineDto[]; totalMinor: number }> {
    if (keys.length === 0) return { lines: [], totalMinor: 0 };
    const rules = new Map((await this.store.listAddonPricingRules()).map((r) => [r.addonKey, r]));
    const lines: QuoteAddonLineDto[] = [];
    for (const key of keys) {
      const rule = rules.get(key);
      if (!rule || !rule.active) {
        throw new ProblemError(422, 'ADDON_UNAVAILABLE', `The add-on "${key}" is not available right now`);
      }
      if (rule.currency.toUpperCase() !== currency.toUpperCase()) {
        throw new ProblemError(422, 'ADDON_CURRENCY_MISMATCH', `${rule.displayName} cannot be billed in ${currency}`);
      }
      lines.push({
        addonKey: rule.addonKey,
        displayName: rule.displayName,
        category: rule.category,
        wholesaleMinor: rule.wholesaleMinor,
        retailMinor: calculateRetailMinor(rule.wholesaleMinor, rule),
      });
    }
    return { lines, totalMinor: lines.reduce((sum, l) => sum + l.retailMinor, 0) };
  }

  async updateAddonRule(
    addonKey: AddonKey,
    patch: UpdateAddonPricingRuleInput,
    updatedBy: string,
  ): Promise<AddonPricingRuleDto> {
    const updated = await this.store.updateAddonPricingRule(addonKey, patch, updatedBy);
    if (!updated) throw new ProblemError(404, 'ADDON_NOT_FOUND', `Unknown add-on ${addonKey}`);
    return toAddonRuleDto(updated);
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

function toAddonRuleDto(r: AddonPricingRuleRecord): AddonPricingRuleDto {
  const retailMinor = calculateRetailMinor(r.wholesaleMinor, r);
  return { ...r, retailMinor, marginMinor: retailMinor - r.wholesaleMinor };
}
