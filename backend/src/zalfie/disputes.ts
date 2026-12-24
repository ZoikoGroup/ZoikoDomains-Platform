// Chargebacks on Zalfie payments. The Stripe webhook hands us every dispute event for a payment that is not a
// domain order; if the payment is one of ours we record the dispute, tell Finance, and if the dispute is lost
// we end the plan the same way a refund does.
import type { ZalfieBillingService } from './billing.js';
import type { ZalfieChargeStore } from './billing-store.js';
import type { ZalfieControls } from './controls.js';
import type { ZalfieControlsStore } from './controls-store.js';

export interface ZalfieDisputeEvent {
  id: string;
  amountMinor: number;
  currency: string;
  reason: string | null;
  status: string;
  evidenceDueBy: string | null;
}

export interface ZalfieDisputeHandler {
  /** Returns true when the payment belonged to Zalfie (so the caller need look no further). */
  handle(paymentIntentId: string, dispute: ZalfieDisputeEvent): Promise<boolean>;
}

export class ZalfieDisputes implements ZalfieDisputeHandler {
  constructor(
    private readonly charges: ZalfieChargeStore,
    private readonly store: ZalfieControlsStore,
    private readonly billing: Pick<ZalfieBillingService, 'chargebackLost'>,
    private readonly controls: Pick<ZalfieControls, 'flag'>,
    private readonly alert?: (subject: string, text: string) => Promise<void>,
    private readonly log?: (message: string) => void,
  ) {}

  async handle(paymentIntentId: string, d: ZalfieDisputeEvent): Promise<boolean> {
    const charge = await this.charges.getChargeByIntent(paymentIntentId);
    if (!charge) return false;

    const before = await this.store.getDispute(d.id);
    const outcome = d.status === 'lost' ? 'lost' : d.status === 'won' ? 'won' : null;
    await this.store.upsertDispute({
      disputeId: d.id, chargeId: charge.chargeId, tenantId: charge.tenantId, amountMinor: d.amountMinor, currency: d.currency,
      reason: d.reason, status: d.status, evidenceDueBy: d.evidenceDueBy, outcome,
      closedAt: outcome || d.status === 'warning_closed' ? new Date().toISOString() : null,
    });

    if (!before) {
      await this.controls.flag('dispute', `payment ${charge.chargeId.slice(0, 8)}`, {
        disputeId: d.id, chargeId: charge.chargeId, tenantId: charge.tenantId, amountMinor: d.amountMinor, currency: d.currency, reason: d.reason, evidenceDueBy: d.evidenceDueBy,
      }, d.id);
      await this.tell(
        'Zalfie payment disputed',
        `A customer disputed a Zalfie payment (${(d.amountMinor / 100).toFixed(2)} ${d.currency.toUpperCase()}, reason: ${d.reason ?? 'not given'}).\n` +
          `Payment ${charge.chargeId}, dispute ${d.id}.${d.evidenceDueBy ? ` Evidence is due by ${d.evidenceDueBy.slice(0, 10)}.` : ''}\n` +
          'Respond in the Stripe dashboard. The plan stays on while the dispute is open.',
      );
    }

    if (outcome === 'lost') {
      const done = await this.billing.chargebackLost(charge.chargeId);
      if (done?.status === 'CHARGEBACK') {
        await this.tell('Zalfie dispute lost', `The dispute ${d.id} was lost. The plan for payment ${charge.chargeId} has ended, like a refund.`);
      }
    } else if (outcome === 'won') {
      this.log?.(`[zalfie] dispute ${d.id} was won`);
    }
    return true;
  }

  private async tell(subject: string, text: string): Promise<void> {
    try {
      await this.alert?.(subject, text);
    } catch (e) {
      this.log?.(`[zalfie] could not send a dispute alert: ${(e as Error).message}`);
    }
  }
}
