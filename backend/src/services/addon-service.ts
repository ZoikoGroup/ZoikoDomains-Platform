import type { OrderAddonDto, OrderDto, QuoteAddonLineDto } from '@zoiko/shared';
import type { Store } from '../store/types.js';
import type { DomainDnsService } from './domain-dns-service.js';
import { ProblemError } from './errors.js';

/** Add-on states that mean "delivered (or being validated)": these are charged. */
export const CHARGEABLE_ADDON_STATES: OrderAddonDto['status'][] = ['ACTIVE', 'PENDING_VALIDATION'];

/**
 * Creates and provisions the add-on lines of an order. Provisioning happens BEFORE the
 * card is captured; the caller captures only what was delivered, so a failed add-on is
 * never charged (the uncaptured remainder of the authorization is released by Stripe).
 */
export class AddonService {
  constructor(
    private readonly store: Store,
    private readonly dns: DomainDnsService,
  ) {}

  async recordOrderAddons(
    order: OrderDto,
    lines: QuoteAddonLineDto[],
    domainId: string | null,
  ): Promise<OrderAddonDto[]> {
    if (lines.length === 0) return [];
    return this.store.createOrderAddons(
      lines.map((l) => ({
        orderId: order.orderId,
        tenantId: order.tenantId,
        domainId,
        domainALabel: order.domainName,
        addonKey: l.addonKey,
        displayName: l.displayName,
        category: l.category,
        wholesaleMinor: l.wholesaleMinor,
        retailMinor: l.retailMinor,
        currency: order.currency,
      })),
    );
  }

  /**
   * Provision every PENDING add-on of the order on `domainId`. Idempotent: lines that were
   * already provisioned or failed are left alone. Returns the total to charge for add-ons.
   */
  async provisionOrderAddons(
    order: OrderDto,
    domainId: string,
    userId: string,
  ): Promise<{ chargeableMinor: number; addons: OrderAddonDto[] }> {
    const lines = await this.store.listOrderAddons(order.tenantId, order.orderId);
    if (lines.length === 0) return { chargeableMinor: 0, addons: [] };
    const actor = await this.store.findUserById(userId);
    if (!actor || actor.tenantId !== order.tenantId) {
      throw new ProblemError(409, 'ADDON_OWNER_MISSING', 'Account for this order could not be found');
    }

    const out: OrderAddonDto[] = [];
    for (const line of lines) {
      if (line.status !== 'PENDING') {
        out.push(line);
        continue;
      }
      try {
        if (line.category !== 'PRIVACY') throw new Error(`Add-on ${line.addonKey} is no longer offered`);
        await this.dns.updateSettingsWithLog(actor, domainId, { privacyEnabled: true });
        out.push(
          (await this.store.updateOrderAddon(order.tenantId, line.orderAddonId, {
            status: 'ACTIVE',
            domainId,
            failureReason: null,
          }))!,
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Provisioning failed';
        out.push(
          (await this.store.updateOrderAddon(order.tenantId, line.orderAddonId, {
            status: 'FAILED',
            domainId,
            failureReason: `${reason.slice(0, 300)} (not charged)`,
          }))!,
        );
      }
    }
    return { chargeableMinor: chargeableAddonsMinor(out), addons: out };
  }

  /** The domain purchase did not happen: nothing is provisioned or charged. */
  async cancelOrderAddons(order: OrderDto, reason: string): Promise<void> {
    const lines = await this.store.listOrderAddons(order.tenantId, order.orderId);
    for (const line of lines.filter((l) => l.status === 'PENDING')) {
      await this.store.updateOrderAddon(order.tenantId, line.orderAddonId, {
        status: 'CANCELED',
        failureReason: reason,
      });
    }
  }

  listOrderAddons(tenantId: string, orderId: string): Promise<OrderAddonDto[]> {
    return this.store.listOrderAddons(tenantId, orderId);
  }
}

export function chargeableAddonsMinor(addons: OrderAddonDto[]): number {
  return addons
    .filter((a) => CHARGEABLE_ADDON_STATES.includes(a.status))
    .reduce((sum, a) => sum + a.retailMinor, 0);
}
