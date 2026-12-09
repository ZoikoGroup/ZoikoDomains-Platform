import { Resend } from 'resend';
import type { Store } from '../store/types.js';

export type EmailEventKey =
  | 'auth.signup_otp'
  | 'auth.password_reset_otp'
  | 'auth.password_changed'
  | 'auth.admin_login_alert'
  | 'billing.order_receipt'
  | 'billing.payment_voided'
  | 'billing.renewal_receipt'
  | 'domain.registered'
  | 'domain.expiring_reminder'
  | 'domain.registrant_verification'
  | 'domain.transfer_initiated'
  | 'domain.deleted_restored'
  | 'security.domain_unlocked'
  | 'security.auth_code_viewed'
  | 'security.ownership_changed'
  | 'dns.zone_changed'
  | 'product.updates';

const MANDATORY_EVENTS = new Set<EmailEventKey>([
  'auth.signup_otp',
  'auth.password_reset_otp',
  'auth.password_changed',
  'auth.admin_login_alert',
  'billing.order_receipt',
  'billing.payment_voided',
  'billing.renewal_receipt',
  'domain.expiring_reminder',
  'domain.registrant_verification',
  'domain.transfer_initiated',
  'domain.deleted_restored',
  'security.domain_unlocked',
  'security.auth_code_viewed',
  'security.ownership_changed',
]);

export interface EmailSendPayload {
  from: string;
  to: string;
  replyTo: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailTransport {
  send(payload: EmailSendPayload): Promise<{ id: string | null; error?: string | null }>;
}

class ResendTransport implements EmailTransport {
  private readonly client: Resend;

  constructor(apiKey: string) {
    this.client = new Resend(apiKey);
  }

  async send(payload: EmailSendPayload): Promise<{ id: string | null; error?: string | null }> {
    const { data, error } = await this.client.emails.send({
      from: payload.from,
      to: payload.to,
      replyTo: payload.replyTo,
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
    });
    if (error) {
      return { id: null, error: error.message };
    }
    return { id: data?.id ?? null };
  }
}

export function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface EmailServiceOptions {
  apiKey?: string;
  from: string;
  replyTo: string;
  appUrl: string;
  strictOtp?: boolean;
  transport?: EmailTransport | null;
}

export class EmailService {
  private readonly transport: EmailTransport | null;
  private readonly from: string;
  private readonly replyTo: string;
  private readonly appUrl: string;
  private readonly strictOtp: boolean;

  constructor(
    private readonly store: Store,
    opts: EmailServiceOptions,
  ) {
    this.from = opts.from;
    this.replyTo = opts.replyTo;
    this.appUrl = opts.appUrl.replace(/\/$/, '');
    this.strictOtp = Boolean(opts.strictOtp);
    if (opts.transport !== undefined) {
      this.transport = opts.transport;
    } else if (opts.apiKey && opts.apiKey.trim().length > 0) {
      this.transport = new ResendTransport(opts.apiKey.trim());
    } else {
      this.transport = null;
    }
  }

  isConfigured(): boolean {
    return Boolean(this.transport);
  }

  private async shouldSend(userId: string | undefined, eventKey: EmailEventKey): Promise<boolean> {
    if (MANDATORY_EVENTS.has(eventKey)) return true;
    if (!userId) return true;
    const prefs = await this.store.getEmailPreferences(userId);
    if (eventKey === 'domain.registered') return prefs.domainRegistrationOn;
    if (eventKey === 'dns.zone_changed') {
      return prefs.dnsAndSslAlertsOn;
    }
    if (eventKey === 'product.updates') return prefs.productUpdatesOn;
    return true;
  }

  private renderZoikoEmailLayout(input: {
    heading: string;
    bodyHtml: string;
    ctaLabel?: string;
    ctaUrl?: string;
    securityNotice?: string;
    isOptional?: boolean;
  }): string {
    const ctaBlock =
      input.ctaLabel && input.ctaUrl
        ? `<p style="margin:24px 0 0;">
             <a href="${esc(input.ctaUrl)}" style="display:inline-block;background:#0a7c78;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:6px;">
               ${esc(input.ctaLabel)}
             </a>
           </p>`
        : '';

    const noticeBlock = input.securityNotice
      ? `<p style="margin:20px 0 0;padding:12px 14px;background:#f4f4f5;border-radius:6px;font-size:12.5px;line-height:18px;color:#525252;">
           ${esc(input.securityNotice)}
         </p>`
      : '';

    const prefsLink = input.isOptional
      ? ` &middot; <a href="${esc(`${this.appUrl}/account`)}" style="color:#0a7c78;text-decoration:underline;">Manage email preferences</a>`
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#171717;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #e5e5e5;border-radius:10px;overflow:hidden;">
          <tr>
            <td style="background:#181a15;padding:18px 24px;border-bottom:3px solid #0a7c78;">
              <span style="font-size:16px;font-weight:700;color:#ffffff;letter-spacing:-0.01em;">Zoiko Domains</span>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 24px;">
              <h1 style="margin:0 0 14px;font-size:20px;line-height:26px;font-weight:600;color:#171717;">${esc(input.heading)}</h1>
              <div style="font-size:14px;line-height:21px;color:#3f3f46;">
                ${input.bodyHtml}
              </div>
              ${ctaBlock}
              ${noticeBlock}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;border-top:1px solid #eeeeee;background:#fafafa;font-size:12px;line-height:18px;color:#737373;">
              Managed by Zoiko Domains${prefsLink}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  private async dispatch(input: {
    userId?: string | null;
    to: string;
    eventKey: EmailEventKey;
    subject: string;
    html: string;
    text: string;
    throwOnFailure?: boolean;
  }): Promise<void> {
    const allowed = await this.shouldSend(input.userId ?? undefined, input.eventKey);
    if (!allowed) {
      await this.store
        .recordEmailDelivery({
          userId: input.userId ?? null,
          recipient: input.to,
          eventKey: input.eventKey,
          subject: input.subject,
          status: 'SKIPPED_OPT_OUT',
        })
        .catch(() => undefined);
      return;
    }

    if (!this.transport) {
      await this.store
        .recordEmailDelivery({
          userId: input.userId ?? null,
          recipient: input.to,
          eventKey: input.eventKey,
          subject: input.subject,
          status: 'DEV_NOOP',
        })
        .catch(() => undefined);
      if (input.throwOnFailure) {
        throw new Error('Email delivery is not configured (missing RESEND_API_KEY)');
      }
      return;
    }

    try {
      const result = await this.transport.send({
        from: this.from,
        to: input.to,
        replyTo: this.replyTo,
        subject: input.subject,
        html: input.html,
        text: input.text,
      });

      if (result.error) {
        await this.store
          .recordEmailDelivery({
            userId: input.userId ?? null,
            recipient: input.to,
            eventKey: input.eventKey,
            subject: input.subject,
            status: 'FAILED',
            errorMessage: result.error,
          })
          .catch(() => undefined);
        if (input.throwOnFailure) {
          throw new Error(result.error);
        }
        return;
      }

      await this.store
        .recordEmailDelivery({
          userId: input.userId ?? null,
          recipient: input.to,
          eventKey: input.eventKey,
          subject: input.subject,
          status: 'SENT',
          providerId: result.id,
        })
        .catch(() => undefined);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown email error';
      await this.store
        .recordEmailDelivery({
          userId: input.userId ?? null,
          recipient: input.to,
          eventKey: input.eventKey,
          subject: input.subject,
          status: 'FAILED',
          errorMessage: msg,
        })
        .catch(() => undefined);
      if (input.throwOnFailure) {
        throw err;
      }
    }
  }

  async sendOtpEmail(input: {
    to: string;
    name: string;
    code: string;
    purpose: 'signup_verify' | 'password_reset' | 'step_up';
    userId?: string;
  }): Promise<void> {
    const isSignup = input.purpose === 'signup_verify';
    const isStepUp = input.purpose === 'step_up';
    const eventKey: EmailEventKey = isSignup ? 'auth.signup_otp' : 'auth.password_reset_otp';
    const subject = isSignup
      ? 'Verify your Zoiko Domains account'
      : isStepUp
        ? "Verify it's you — Zoiko Domains"
        : 'Reset your Zoiko Domains password';
    const heading = isSignup
      ? 'Verify your email address'
      : isStepUp
        ? "Verify it's you"
        : 'Reset your password';
    const actionLine = isSignup
      ? 'Enter this 6-digit verification code to finish setting up your Zoiko Domains account:'
      : 'Enter this 6-digit verification code to reset your Zoiko Domains password:';

    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0 0 16px;">${esc(actionLine)}</p>
      <div style="padding:14px 18px;background:#f4f4f5;border:1px solid #e5e5e5;border-radius:8px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:26px;font-weight:700;letter-spacing:6px;color:#171717;">
        ${esc(input.code)}
      </div>
      <p style="margin:14px 0 0;font-size:13px;color:#525252;">This code expires in 10 minutes.</p>`;

    const html = this.renderZoikoEmailLayout({
      heading,
      bodyHtml,
      securityNotice: "If you didn't request this, ignore this email.",
    });

    const text = `Hi ${input.name || 'there'},\n\n${actionLine}\n\n${input.code}\n\nThis code expires in 10 minutes.\nIf you didn't request this, ignore this email.\n\nManaged by Zoiko Domains`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey,
      subject,
      html,
      text,
      throwOnFailure: this.strictOtp,
    });
  }

  async sendPasswordChangedEmail(input: {
    to: string;
    name: string;
    userId?: string;
  }): Promise<void> {
    const subject = 'Your Zoiko Domains password was changed';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">Your Zoiko Domains account password has been updated. All active sessions have been signed out for your protection.</p>`;

    const html = this.renderZoikoEmailLayout({
      heading: 'Password updated',
      bodyHtml,
      ctaLabel: 'Sign in to Zoiko Domains',
      ctaUrl: `${this.appUrl}/login`,
      securityNotice: 'If you did not make this change, contact support@zoikodomains.com immediately.',
    });

    const text = `Hi ${input.name || 'there'},\n\nYour Zoiko Domains account password has been updated. If you did not make this change, contact support@zoikodomains.com immediately.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'auth.password_changed',
      subject,
      html,
      text,
    });
  }

  async sendAdminLoginAlertEmail(input: {
    to: string;
    name: string;
    timestamp: string;
    userId?: string;
  }): Promise<void> {
    if (input.userId) {
      const prefs = await this.store.getEmailPreferences(input.userId).catch(() => null);
      if (prefs && prefs.loginAlertsOn === false) {
        return;
      }
    }
    const subject = 'Admin sign-in alert — Zoiko Domains';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'Admin')},</p>
      <p style="margin:0;">An administrator sign-in was recorded on your Zoiko Domains account at <strong>${esc(input.timestamp)}</strong>.</p>`;

    const html = this.renderZoikoEmailLayout({
      heading: 'Administrator sign-in alert',
      bodyHtml,
      ctaLabel: 'Open Admin Console',
      ctaUrl: `${this.appUrl}/admin`,
      securityNotice: 'If this sign-in was unexpected, revoke sessions and rotate credentials immediately.',
    });

    const text = `Hi ${input.name || 'Admin'},\n\nAn administrator sign-in was recorded at ${input.timestamp}.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'auth.admin_login_alert',
      subject,
      html,
      text,
    });
  }

  async sendOrderReceiptEmail(input: {
    to: string;
    name: string;
    domainName: string;
    years: number;
    totalFormatted: string;
    orderId: string;
    paymentStatus: string;
    userId?: string;
  }): Promise<void> {
    const subject = `Receipt for ${input.domainName} — Zoiko Domains`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0 0 14px;">Thank you for your order with Zoiko Domains. Here are your receipt details:</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="6" style="border:1px solid #e5e5e5;border-radius:6px;font-size:13px;">
        <tr><td style="color:#737373;">Domain</td><td align="right" style="font-weight:600;">${esc(input.domainName)}</td></tr>
        <tr><td style="color:#737373;">Term</td><td align="right">${esc(String(input.years))} year(s)</td></tr>
        <tr><td style="color:#737373;">Total paid</td><td align="right" style="font-weight:600;">${esc(input.totalFormatted)}</td></tr>
        <tr><td style="color:#737373;">Payment status</td><td align="right">${esc(input.paymentStatus)}</td></tr>
        <tr><td style="color:#737373;">Order ID</td><td align="right" style="font-family:ui-monospace,monospace;">${esc(input.orderId)}</td></tr>
      </table>`;

    const html = this.renderZoikoEmailLayout({
      heading: 'Order receipt',
      bodyHtml,
      ctaLabel: 'View Order',
      ctaUrl: `${this.appUrl}/billing/orders/${input.orderId}`,
    });

    const text = `Order receipt — ${input.domainName} (${input.years} year(s))\nTotal paid: ${input.totalFormatted}\nStatus: ${input.paymentStatus}\nOrder ID: ${input.orderId}`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'billing.order_receipt',
      subject,
      html,
      text,
    });
  }

  async sendRenewalReceiptEmail(input: {
    to: string;
    name: string;
    domainName: string;
    years: number;
    totalFormatted: string;
    orderId: string;
    paymentStatus: string;
    userId?: string;
  }): Promise<void> {
    const subject = `Renewal receipt for ${input.domainName} — Zoiko Domains`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0 0 14px;">Your domain renewal has been confirmed. Receipt details:</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="6" style="border:1px solid #e5e5e5;border-radius:6px;font-size:13px;">
        <tr><td style="color:#737373;">Domain</td><td align="right" style="font-weight:600;">${esc(input.domainName)}</td></tr>
        <tr><td style="color:#737373;">Renewed for</td><td align="right">${esc(String(input.years))} year(s)</td></tr>
        <tr><td style="color:#737373;">Total paid</td><td align="right" style="font-weight:600;">${esc(input.totalFormatted)}</td></tr>
        <tr><td style="color:#737373;">Payment status</td><td align="right">${esc(input.paymentStatus)}</td></tr>
        <tr><td style="color:#737373;">Order ID</td><td align="right" style="font-family:ui-monospace,monospace;">${esc(input.orderId)}</td></tr>
      </table>`;

    const html = this.renderZoikoEmailLayout({
      heading: 'Domain renewal receipt',
      bodyHtml,
      ctaLabel: 'View Order',
      ctaUrl: `${this.appUrl}/billing/orders/${input.orderId}`,
    });

    const text = `Domain renewal receipt — ${input.domainName} (${input.years} year(s))\nTotal paid: ${input.totalFormatted}\nStatus: ${input.paymentStatus}\nOrder ID: ${input.orderId}`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'billing.renewal_receipt',
      subject,
      html,
      text,
    });
  }

  async sendPaymentVoidedEmail(input: {
    to: string;
    name: string;
    domainName: string;
    reason: string;
    userId?: string;
  }): Promise<void> {
    const subject = `Payment update for ${input.domainName} — Zoiko Domains`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">We could not complete the order for <strong>${esc(input.domainName)}</strong>. Any pending authorization hold has been released.</p>
      <p style="margin:12px 0 0;font-size:13px;color:#525252;">Reason: ${esc(input.reason)}</p>`;

    const html = this.renderZoikoEmailLayout({
      heading: 'Payment hold released',
      bodyHtml,
      ctaLabel: 'View Billing & Orders',
      ctaUrl: `${this.appUrl}/billing/orders`,
    });

    const text = `We could not complete the order for ${input.domainName}. Any pending authorization hold has been released.\nReason: ${input.reason}`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'billing.payment_voided',
      subject,
      html,
      text,
    });
  }

  async sendDomainRegisteredEmail(input: {
    userId: string;
    to: string;
    name: string;
    domainName: string;
    expiresAt: string | null;
    domainId: string;
  }): Promise<void> {
    const subject = `${input.domainName} is now registered — Zoiko Domains`;
    const expiryText = input.expiresAt ? new Date(input.expiresAt).toDateString() : 'Confirmed';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">Your domain <strong>${esc(input.domainName)}</strong> is active in your Zoiko Domains portfolio.</p>
      <p style="margin:10px 0 0;font-size:13px;color:#525252;">Expiration date: <strong>${esc(expiryText)}</strong></p>`;

    const html = this.renderZoikoEmailLayout({
      heading: 'Domain registered',
      bodyHtml,
      ctaLabel: 'Manage Domain',
      ctaUrl: `${this.appUrl}/domains/${input.domainId}`,
      isOptional: true,
    });

    const text = `Your domain ${input.domainName} is active in your Zoiko Domains portfolio. Expiration: ${expiryText}.`;

    await this.dispatch({
      userId: input.userId,
      to: input.to,
      eventKey: 'domain.registered',
      subject,
      html,
      text,
    });
  }

  async sendSecurityAlertEmail(input: {
    to: string;
    name: string;
    domainName: string;
    actionTitle: string;
    summary: string;
    domainId?: string;
    eventKey?:
      | 'security.domain_unlocked'
      | 'security.auth_code_viewed'
      | 'security.ownership_changed'
      | 'domain.transfer_initiated'
      | 'domain.deleted_restored';
    userId?: string;
  }): Promise<void> {
    const subject = `Security alert: ${input.actionTitle} (${input.domainName})`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0 0 10px;">A security-sensitive action occurred for <strong>${esc(input.domainName)}</strong>:</p>
      <p style="margin:0;padding:12px 14px;background:#fefce8;border:1px solid #fde047;border-radius:6px;font-size:13.5px;color:#171717;">
        <strong>${esc(input.actionTitle)}</strong><br/>${esc(input.summary)}
      </p>`;

    const html = this.renderZoikoEmailLayout({
      heading: input.actionTitle,
      bodyHtml,
      ctaLabel: input.domainId ? 'Review Domain Security' : 'Open My Domains',
      ctaUrl: input.domainId ? `${this.appUrl}/domains/${input.domainId}` : `${this.appUrl}/domains`,
      securityNotice: 'If you did not authorize this change, lock your domain and contact support@zoikodomains.com immediately.',
    });

    const text = `Security alert for ${input.domainName}: ${input.actionTitle} — ${input.summary}`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: input.eventKey ?? 'security.domain_unlocked',
      subject,
      html,
      text,
    });
  }

  async sendDnsNoticeEmail(input: {
    userId: string;
    to: string;
    name: string;
    domainName: string;
    summary: string;
    domainId: string;
  }): Promise<void> {
    const eventKey = 'dns.zone_changed' as const;
    const subject = `DNS configuration updated for ${input.domainName}`;

    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">${esc(input.summary)}</p>`;

    const html = this.renderZoikoEmailLayout({
      heading: 'DNS settings updated',
      bodyHtml,
      ctaLabel: 'View DNS & Security',
      ctaUrl: `${this.appUrl}/dns-security?domain=${encodeURIComponent(input.domainId)}`,
      isOptional: true,
    });

    const text = `${input.domainName}: ${input.summary}`;

    await this.dispatch({
      userId: input.userId,
      to: input.to,
      eventKey,
      subject,
      html,
      text,
    });
  }

  async sendRegistrantVerificationEmail(input: {
    to: string;
    name: string;
    domainName: string;
    deadline: string | null;
    failed: boolean;
    userId?: string;
  }): Promise<void> {
    const subject = input.failed
      ? `Urgent: ${input.domainName} may be suspended - verify your contact email`
      : `Action required: verify the contact email for ${input.domainName}`;
    const when = input.deadline ? ` by <strong>${esc(new Date(input.deadline).toDateString())}</strong>` : '';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0 0 12px;">ICANN rules require the owner of <strong>${esc(input.domainName)}</strong> to confirm their email address${when}. ${input.failed ? 'The deadline has passed, so the registry may suspend the domain until it is verified.' : 'If it is not verified in time, the registry suspends the domain and its website and email stop working.'}</p>
      <p style="margin:0;">Look for an email titled "verify your email address" from our registrar partner (check spam), and click the link inside. Contact support if you cannot find it.</p>`;
    const html = this.renderZoikoEmailLayout({
      heading: 'Verify your domain contact email',
      bodyHtml,
      ctaLabel: 'View domains',
      ctaUrl: `${this.appUrl}/domains`,
    });
    const text = `Verify the contact email for ${input.domainName}${input.deadline ? ` by ${input.deadline}` : ''} or the registry may suspend it. Look for the verification email from our registrar partner.`;
    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'domain.registrant_verification',
      subject,
      html,
      text,
    });
  }

  async sendExpiryReminderEmail(input: {
    to: string;
    name: string;
    domainName: string;
    expiresAt: string;
    daysLeft: number;
    domainId: string;
    userId?: string;
  }): Promise<void> {
    const subject = `Action required: ${input.domainName} expires in ${input.daysLeft} day(s)`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">Your domain <strong>${esc(input.domainName)}</strong> is scheduled to expire on <strong>${esc(new Date(input.expiresAt).toDateString())}</strong> (${esc(String(input.daysLeft))} day(s) remaining).</p>`;

    const html = this.renderZoikoEmailLayout({
      heading: 'Domain renewal reminder',
      bodyHtml,
      ctaLabel: 'Review Renewals',
      ctaUrl: `${this.appUrl}/renewals`,
    });

    const text = `${input.domainName} expires on ${input.expiresAt} (${input.daysLeft} day(s) remaining). Visit ${this.appUrl}/renewals to renew.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'domain.expiring_reminder',
      subject,
      html,
      text,
    });
  }
}
