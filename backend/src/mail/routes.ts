import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  CreateMailAliasSchema,
  CreateMailboxSchema,
  CreateMailForwardSchema,
  ApplyMailDnsSchema,
  EnableMailDomainSchema,
  RequestExternalMailDomainSchema,
  SetMailVerificationCodeSchema,
  SetMailboxPasswordSchema,
  UpdateMailboxSchema,
  UpsertMailPlanSchema,
  MailQuoteRequestSchema,
  MailCheckoutPurchaseSchema,
  UpdateMailSubscriptionSchema,
  type AuthUser,
} from '@zoiko/shared';
import { z } from 'zod';
import type { MailBillingService } from './mail-billing.js';
import type { MailActor, MailService } from './mail-service.js';
import type { ExternalMailDomains } from './external-domains.js';

const idSchema = z.string().uuid('Invalid identifier');

export interface MailRouteDeps {
  mail: MailService;
  /** "Own domains": email on domains registered elsewhere. */
  externalDomains?: ExternalMailDomains;
  /** Recurring billing; routes are only registered when payments are available. */
  billing?: MailBillingService;
  requireSession(req: FastifyRequest): Promise<AuthUser>;
  requireStepUp(req: FastifyRequest, user: AuthUser): void;
  requireAdmin(req: FastifyRequest): Promise<AuthUser>;
  /** Admin allowed to manage customers' domains (support work: ownership checks). Defaults to requireAdmin. */
  requireDomainAdmin?(req: FastifyRequest): Promise<AuthUser>;
  /** Write an admin audit entry (who changed what). */
  audit(admin: AuthUser, action: string, target: string, detail: Record<string, unknown>): Promise<void>;
}

/** Customer-facing Zoiko Mail API under /v1/mail. Every route is tenant-scoped by the session. */
export function registerMailRoutes(app: FastifyInstance, deps: MailRouteDeps): void {
  const { mail, billing, requireSession, requireStepUp, requireAdmin, audit } = deps;
  const requireDomainAdmin = deps.requireDomainAdmin ?? requireAdmin;

  if (billing) {
    app.get('/v1/mail/billing', async (req) => {
      const user = await requireSession(req);
      return { billing: await billing.billing(user.tenantId) };
    });

    app.post('/v1/mail/billing/quote', async (req) => {
      const user = await requireSession(req);
      return { quote: await billing.quote(user.tenantId, MailQuoteRequestSchema.parse(req.body)) };
    });

    app.post('/v1/mail/billing/checkout', async (req, reply) => {
      const user = await requireSession(req);
      return reply.status(201).send(await billing.startCheckout(user, MailQuoteRequestSchema.parse(req.body)));
    });

    app.post('/v1/mail/billing/purchase-with-checkout-card', async (req, reply) => {
      const user = await requireSession(req);
      const { paymentIntentId, domainName, ...input } = MailCheckoutPurchaseSchema.parse(req.body);
      const charge = await billing.purchaseWithCheckoutCard(user, input, paymentIntentId);
      // Best effort: the domain may still be registering; the customer can add email later.
      let domainEnabled = false;
      if (domainName) {
        domainEnabled = await mail
          .enableDomain(actorOf(user), domainName)
          .then(() => true)
          .catch(() => false);
      }
      return reply.status(201).send({ charge, domainEnabled });
    });

    app.post<{ Params: { id: string } }>('/v1/mail/billing/checkout/:id/complete', async (req) => {
      const user = await requireSession(req);
      return { charge: await billing.completeCheckout(user, idSchema.parse(req.params.id)) };
    });

    app.get<{ Params: { id: string } }>('/v1/mail/billing/charges/:id/invoice.pdf', async (req, reply) => {
      const user = await requireSession(req);
      const { filename, bytes } = await billing.invoicePdf(user.tenantId, idSchema.parse(req.params.id));
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('Cache-Control', 'private, no-store')
        .send(Buffer.from(bytes));
    });

    app.patch('/v1/mail/billing/subscription', async (req) => {
      const user = await requireSession(req);
      const body = UpdateMailSubscriptionSchema.parse(req.body);
      // Cancelling ends paid service: confirm it is really the account owner.
      if (body.cancelAtPeriodEnd === true) requireStepUp(req, user);
      return { billing: await billing.updateSubscription(user, body) };
    });
  }
  const actorOf = (u: AuthUser): MailActor => ({ tenantId: u.tenantId, userId: u.userId, email: u.email });

  app.get('/v1/mail/plans', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=60');
    return { plans: await mail.listPlans() };
  });

  // Admin: plans and prices.
  app.get('/v1/admin/mail/plans', async (req) => {
    await requireAdmin(req);
    return { plans: await mail.listPlansForAdmin() };
  });

  app.put<{ Params: { code: string } }>('/v1/admin/mail/plans/:code', async (req) => {
    const admin = await requireAdmin(req);
    const body = UpsertMailPlanSchema.parse({ ...(req.body as object), code: req.params.code });
    const plan = await mail.savePlan(body);
    await audit(admin, 'MAIL_PLAN_SAVED', plan.code, {
      priceMonthMinor: plan.priceMonthMinor,
      priceYearMinor: plan.priceYearMinor,
      wholesaleMonthMinor: plan.wholesaleMonthMinor,
      storageGb: plan.storageGb,
      active: plan.active,
    });
    return { plan };
  });

  app.get('/v1/mail/overview', async (req) => {
    const user = await requireSession(req);
    return { overview: await mail.overview(user.tenantId) };
  });

  // Own domains: registered at another registrar. Separate from domains registered with us.
  const own = deps.externalDomains;
  if (own) {
    app.get('/v1/mail/own-domains', async (req) => {
      const user = await requireSession(req);
      return { domains: await own.list(user.tenantId) };
    });

    app.post('/v1/mail/own-domains', async (req, reply) => {
      const user = await requireSession(req);
      const body = RequestExternalMailDomainSchema.parse(req.body);
      return reply.status(201).send({ domain: await own.request(actorOf(user), body.domainName) });
    });

    app.get<{ Params: { id: string } }>('/v1/mail/own-domains/:id', async (req) => {
      const user = await requireSession(req);
      return { domain: await own.get(user.tenantId, idSchema.parse(req.params.id)) };
    });

    app.post<{ Params: { id: string } }>('/v1/mail/own-domains/:id/check', async (req) => {
      const user = await requireSession(req);
      return { domain: await own.check(actorOf(user), idSchema.parse(req.params.id)) };
    });

    app.delete<{ Params: { id: string } }>('/v1/mail/own-domains/:id', async (req, reply) => {
      const user = await requireSession(req);
      requireStepUp(req, user);
      await own.remove(actorOf(user), idSchema.parse(req.params.id));
      return reply.status(204).send();
    });

    // Admin: activation in the Openprovider panel (no API), then mailboxes are turned on.
    app.get('/v1/admin/mail/own-domains', async (req) => {
      await requireDomainAdmin(req);
      return { domains: await own.adminList() };
    });

    app.put<{ Params: { id: string } }>('/v1/admin/mail/own-domains/:id/activation-code', async (req) => {
      const admin = await requireDomainAdmin(req);
      const id = idSchema.parse(req.params.id);
      const { code } = SetMailVerificationCodeSchema.parse(req.body);
      const domain = await own.adminSetActivationCode(actorOf(admin), id, code);
      await audit(admin, 'OWN_DOMAIN_ACTIVATION_CODE_SET', domain.domainName, { claimId: id, customerId: domain.customer?.customerId ?? null });
      return { domain };
    });

    app.post<{ Params: { id: string } }>('/v1/admin/mail/own-domains/:id/activate', async (req) => {
      const admin = await requireDomainAdmin(req);
      const id = idSchema.parse(req.params.id);
      const domain = await own.adminActivate({ ...actorOf(admin), email: admin.email }, id);
      await audit(admin, 'OWN_DOMAIN_ACTIVATED', domain.domainName, { claimId: id, customerId: domain.customer?.customerId ?? null });
      return { domain };
    });

    app.post<{ Params: { id: string } }>('/v1/admin/mail/own-domains/:id/close', async (req) => {
      const admin = await requireDomainAdmin(req);
      const id = idSchema.parse(req.params.id);
      const { reason } = z.object({ reason: z.string().trim().max(300).default('') }).parse(req.body ?? {});
      const before = await own.adminGet(id);
      await own.adminClose(actorOf(admin), id, reason);
      await audit(admin, 'OWN_DOMAIN_CLOSED', before.domainName, { claimId: id, customerId: before.customer?.customerId ?? null, reason });
      return { closed: true };
    });
  }

  // Domains
  app.post('/v1/mail/domains', async (req, reply) => {
    const user = await requireSession(req);
    const body = EnableMailDomainSchema.parse(req.body);
    const replaceMx = (req.body as { replaceMx?: unknown } | undefined)?.replaceMx === true;
    // Turns on email and sets up its DNS records in one step; dns tells the UI what happened.
    return reply.status(201).send(await mail.enableDomainWithDns(actorOf(user), body.domainName, { replaceMx }));
  });

  /** Add mailboxes that already exist at the provider for this domain (nothing is changed there). */
  app.post<{ Params: { id: string } }>('/v1/mail/domains/:id/import', async (req) => {
    const user = await requireSession(req);
    return mail.importForDomain(actorOf(user), idSchema.parse(req.params.id));
  });

  app.post<{ Params: { id: string } }>('/v1/mail/domains/:id/dns/apply', async (req) => {
    const user = await requireSession(req);
    const body = ApplyMailDnsSchema.parse(req.body ?? {});
    return mail.applyDns(actorOf(user), idSchema.parse(req.params.id), { replaceMx: body.replaceMx });
  });

  app.get<{ Params: { id: string } }>('/v1/mail/domains/:id/dns/check', async (req) => {
    const user = await requireSession(req);
    return mail.checkDns(actorOf(user), idSchema.parse(req.params.id));
  });

  app.get<{ Params: { id: string } }>('/v1/mail/domains/:id/dns', async (req) => {
    const user = await requireSession(req);
    return { records: await mail.dnsRecords(user.tenantId, idSchema.parse(req.params.id)) };
  });

  app.delete<{ Params: { id: string } }>('/v1/mail/domains/:id', async (req, reply) => {
    const user = await requireSession(req);
    requireStepUp(req, user);
    await mail.removeDomain(actorOf(user), idSchema.parse(req.params.id));
    return reply.status(204).send();
  });

  // Mailboxes
  app.get('/v1/mail/mailboxes', async (req) => {
    const user = await requireSession(req);
    return { mailboxes: await mail.listMailboxes(user.tenantId) };
  });

  app.post('/v1/mail/mailboxes', async (req, reply) => {
    const user = await requireSession(req);
    const body = CreateMailboxSchema.parse(req.body);
    return reply.status(201).send({ mailbox: await mail.createMailbox(actorOf(user), body) });
  });

  app.patch<{ Params: { id: string } }>('/v1/mail/mailboxes/:id', async (req) => {
    const user = await requireSession(req);
    const body = UpdateMailboxSchema.parse(req.body);
    return { mailbox: await mail.updateMailbox(actorOf(user), idSchema.parse(req.params.id), body) };
  });

  app.post<{ Params: { id: string } }>('/v1/mail/mailboxes/:id/password', async (req, reply) => {
    const user = await requireSession(req);
    const body = SetMailboxPasswordSchema.parse(req.body);
    await mail.setPassword(actorOf(user), idSchema.parse(req.params.id), body.password);
    return reply.status(204).send();
  });

  /** Recovery email: step 1 sends a code to the new address, step 2 saves it when the code is right. */
  app.post<{ Params: { id: string } }>('/v1/mail/mailboxes/:id/recovery-email', async (req) => {
    const user = await requireSession(req);
    const body = z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254) }).parse(req.body);
    return mail.startRecoveryVerification(actorOf(user), idSchema.parse(req.params.id), body.email);
  });

  app.post<{ Params: { id: string } }>('/v1/mail/mailboxes/:id/recovery-email/verify', async (req) => {
    const user = await requireSession(req);
    const body = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }).parse(req.body);
    return { mailbox: await mail.confirmRecoveryVerification(actorOf(user), idSchema.parse(req.params.id), body.code) };
  });

  /** "Open webmail": a single-use ticket that signs the owner into this mailbox without its password. */
  app.post<{ Params: { id: string } }>('/v1/mail/mailboxes/:id/webmail-ticket', async (req) => {
    const user = await requireSession(req);
    return mail.webmailTicket(actorOf(user), idSchema.parse(req.params.id));
  });

  /** Lost phone: the domain admin turns off the user's webmail two-factor. */
  app.post<{ Params: { id: string } }>('/v1/mail/mailboxes/:id/2fa/reset', async (req) => {
    const user = await requireSession(req);
    requireStepUp(req, user);
    return { mailbox: await mail.resetTwoFactor(actorOf(user), idSchema.parse(req.params.id)) };
  });

  app.delete<{ Params: { id: string } }>('/v1/mail/mailboxes/:id', async (req, reply) => {
    const user = await requireSession(req);
    requireStepUp(req, user);
    const q = z.object({ mode: z.enum(['KEEP_SLOT', 'STOP_PAYING']).default('KEEP_SLOT') }).parse(req.query ?? {});
    await mail.deleteMailbox(actorOf(user), idSchema.parse(req.params.id), q.mode);
    return reply.status(204).send();
  });

  /** Cancel just this mailbox at the next renewal (e.g. the user left). Undo with DELETE. */
  app.post<{ Params: { id: string } }>('/v1/mail/mailboxes/:id/cancel', async (req) => {
    const user = await requireSession(req);
    requireStepUp(req, user);
    return { mailbox: await mail.setMailboxCancelAtRenewal(actorOf(user), idSchema.parse(req.params.id), true) };
  });
  app.delete<{ Params: { id: string } }>('/v1/mail/mailboxes/:id/cancel', async (req) => {
    const user = await requireSession(req);
    return { mailbox: await mail.setMailboxCancelAtRenewal(actorOf(user), idSchema.parse(req.params.id), false) };
  });

  // Aliases
  app.post<{ Params: { id: string } }>('/v1/mail/mailboxes/:id/aliases', async (req, reply) => {
    const user = await requireSession(req);
    const body = CreateMailAliasSchema.parse(req.body);
    return reply.status(201).send({ mailbox: await mail.addAlias(actorOf(user), idSchema.parse(req.params.id), body.localPart) });
  });

  app.delete<{ Params: { aliasId: string } }>('/v1/mail/aliases/:aliasId', async (req, reply) => {
    const user = await requireSession(req);
    await mail.removeAlias(actorOf(user), idSchema.parse(req.params.aliasId));
    return reply.status(204).send();
  });

  // Forwards
  app.get('/v1/mail/forwards', async (req) => {
    const user = await requireSession(req);
    return { forwards: await mail.listForwards(user.tenantId) };
  });

  app.post('/v1/mail/forwards', async (req, reply) => {
    const user = await requireSession(req);
    const body = CreateMailForwardSchema.parse(req.body);
    return reply.status(201).send({ forward: await mail.createForward(actorOf(user), body) });
  });

  app.delete<{ Params: { id: string } }>('/v1/mail/forwards/:id', async (req, reply) => {
    const user = await requireSession(req);
    await mail.deleteForward(actorOf(user), idSchema.parse(req.params.id));
    return reply.status(204).send();
  });
}
