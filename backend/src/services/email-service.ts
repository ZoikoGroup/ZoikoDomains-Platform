import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Resend } from 'resend';
import type { UnsubscribeCategory } from '@zoiko/shared';
import type { Store } from '../store/types.js';

/** Optional (marketing / non-essential) emails and the preference that turns each off. */
const OPTIONAL_EVENT_CATEGORY: Partial<Record<EmailEventKey, Exclude<UnsubscribeCategory, 'all'>>> = {
  'domain.registered': 'domain',
  'dns.zone_changed': 'dns',
  'product.updates': 'product',
};

/** Placeholder replaced per recipient with their signed unsubscribe link. */
const UNSUBSCRIBE_PLACEHOLDER = '__ZD_UNSUBSCRIBE_URL__';

export type EmailEventKey =
  | 'abuse.report_received'
  | 'abuse.report_outcome'
  | 'account.status_changed'
  | 'abuse.report_alert'
  | 'auth.signup_otp'
  | 'auth.password_reset_otp'
  | 'auth.password_changed'
  | 'auth.admin_login_alert'
  | 'auth.customer_login_alert'
  | 'security.totp_updated'
  | 'security.session_revoked'
  | 'account.profile_updated'
  | 'billing.order_receipt'
  | 'billing.payment_voided'
  | 'billing.renewal_receipt'
  | 'billing.refund_issued'
  | 'billing.invoice_copy'
  | 'billing.autorenew_payment_failed'
  | 'billing.mail_plan_notice'
  | 'billing.zalfie_notice'
  | 'domain.registered'
  | 'domain.expiring_reminder'
  | 'domain.registrant_verification'
  | 'domain.transfer_initiated'
  | 'domain.deleted_restored'
  | 'security.domain_unlocked'
  | 'security.domain_locked'
  | 'security.auth_code_viewed'
  | 'security.ownership_changed'
  | 'registrant.annual_whois_reminder'
  | 'support.ticket_created'
  | 'support.ticket_updated'
  | 'incident.notice'
  | 'site.contact_message'
  | 'dns.zone_changed'
  | 'product.updates';

const MANDATORY_EVENTS = new Set<EmailEventKey>([
  'auth.signup_otp',
  'auth.password_reset_otp',
  'auth.password_changed',
  'auth.admin_login_alert',
  'auth.customer_login_alert',
  'security.totp_updated',
  'security.session_revoked',
  'account.status_changed',
  'account.profile_updated',
  'billing.order_receipt',
  'billing.payment_voided',
  'billing.renewal_receipt',
  'billing.refund_issued',
  'billing.invoice_copy',
  'billing.autorenew_payment_failed',
  'billing.mail_plan_notice',
  'billing.zalfie_notice',
  'domain.expiring_reminder',
  'domain.registrant_verification',
  'domain.transfer_initiated',
  'domain.deleted_restored',
  'security.domain_unlocked',
  'security.domain_locked',
  'security.auth_code_viewed',
  'security.ownership_changed',
  'registrant.annual_whois_reminder',
  'support.ticket_created',
  'support.ticket_updated',
  'incident.notice',
  // A visitor's message through the contact form the owner switched on. Not a marketing email.
  'site.contact_message',
]);

export type EmailLayoutKind = 'L1' | 'L2' | 'L3' | 'L4' | 'L5' | 'L6';

const LAYOUT_BADGES: Record<EmailLayoutKind, { label: string; bg: string; color: string }> = {
  L1: { label: 'Action required', bg: '#fef3c7', color: '#92400e' },
  L2: { label: 'Transaction confirmation', bg: '#ecfccb', color: '#3f6212' },
  L3: { label: 'Renewal / expiry warning', bg: '#fef3c7', color: '#92400e' },
  L4: { label: 'Security alert', bg: '#fee2e2', color: '#991b1b' },
  L5: { label: 'Portfolio digest', bg: '#f4f4f5', color: '#252820' },
  L6: { label: 'Important update', bg: '#f4f4f5', color: '#252820' },
};

export interface EmailDetailRow {
  label: string;
  value: string;
  mono?: boolean;
}

export interface EmailReceiptBlock {
  items: Array<{ label: string; note?: string; amount: string }>;
  totalLabel?: string;
  total: string;
  /** Small line under the total, such as "Includes $1.20 tax". */
  totalNote?: string;
}

export interface EmailLayoutInput {
  layout?: EmailLayoutKind;
  preheader?: string;
  /** A short line above the heading in the dark top band, such as "Thank you, Lennox. We've received your payment for". */
  lead?: string;
  heading: string;
  bodyHtml: string;
  details?: EmailDetailRow[];
  ctaLabel?: string;
  ctaUrl?: string;
  /** A plain link under the button, such as "Download PDF receipt". */
  secondaryLabel?: string;
  secondaryUrl?: string;
  /** Line items and a large total, shown above the details. */
  receipt?: EmailReceiptBlock;
  /** A highlighted box, such as "Paid until 24 December 2027". */
  infoBox?: { title: string; body: string };
  /** A "next steps" list: a heading and links, each with a short description. */
  linksHeading?: string;
  links?: Array<{ label: string; url: string; description?: string }>;
  securityNotice?: string;
  noticeId?: string;
  isOptional?: boolean;
}

export interface EmailSendPayload {
  from: string;
  to: string;
  replyTo: string;
  subject: string;
  html: string;
  text: string;
  /** Extra headers, e.g. List-Unsubscribe / List-Unsubscribe-Post (RFC 8058). */
  headers?: Record<string, string>;
  /** Files sent with the email (e.g. an invoice PDF). */
  attachments?: Array<{ filename: string; content: Buffer }>;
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
      ...(payload.headers ? { headers: payload.headers } : {}),
      ...(payload.attachments ? { attachments: payload.attachments } : {}),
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
  /** Signs unsubscribe links (32+ chars). Without it links only work until the server restarts. */
  unsubscribeSecret?: string;
  /** Public API base for the one-click POST, e.g. https://app.example.com/api/v1 */
  apiPublicUrl?: string;
  /** Registered company address for the email footer (EMAIL_COMPANY_ADDRESS). Left out when empty. */
  companyAddress?: string;
  /** Company tax ID for the email footer (EMAIL_TAX_ID). Left out when empty. */
  taxId?: string;
}

export class EmailService {
  private readonly transport: EmailTransport | null;
  private readonly from: string;
  private readonly replyTo: string;
  private readonly appUrl: string;
  private readonly strictOtp: boolean;
  private readonly unsubscribeKey: Buffer;
  private readonly apiPublicUrl: string;
  private readonly companyAddress: string;
  private readonly taxId: string;

  constructor(
    private readonly store: Store,
    opts: EmailServiceOptions,
  ) {
    this.from = opts.from;
    this.replyTo = opts.replyTo;
    this.appUrl = opts.appUrl.replace(/\/$/, '');
    this.strictOtp = Boolean(opts.strictOtp);
    this.unsubscribeKey = opts.unsubscribeSecret
      ? createHmac('sha256', 'zoiko-unsubscribe').update(opts.unsubscribeSecret).digest()
      : randomBytes(32);
    this.apiPublicUrl = (opts.apiPublicUrl ?? `${this.appUrl}/api/v1`).replace(/\/$/, '');
    // Shown in the footer only when set, so no email carries a made-up address or tax number.
    this.companyAddress = (opts.companyAddress ?? process.env.EMAIL_COMPANY_ADDRESS ?? '').trim().slice(0, 200);
    this.taxId = (opts.taxId ?? process.env.EMAIL_TAX_ID ?? '').trim().slice(0, 60);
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

  // ------------------------------------------------------------------ unsubscribe

  /** Signed, non-expiring token: <userId>.<category>.<hmac>. Only turns emails off. */
  createUnsubscribeToken(userId: string, category: UnsubscribeCategory): string {
    const body = `${Buffer.from(userId).toString('base64url')}.${category}`;
    const mac = createHmac('sha256', this.unsubscribeKey).update(body).digest('base64url').slice(0, 32);
    return `${body}.${mac}`;
  }

  verifyUnsubscribeToken(token: string): { userId: string; category: UnsubscribeCategory } | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [uid, category, mac] = parts as [string, string, string];
    if (!['domain', 'dns', 'product', 'all'].includes(category)) return null;
    const expected = createHmac('sha256', this.unsubscribeKey).update(`${uid}.${category}`).digest('base64url').slice(0, 32);
    const a = Buffer.from(mac);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const userId = Buffer.from(uid, 'base64url').toString('utf8');
    return userId ? { userId, category: category as UnsubscribeCategory } : null;
  }

  unsubscribeUrls(userId: string, category: UnsubscribeCategory): { page: string; oneClick: string } {
    const token = encodeURIComponent(this.createUnsubscribeToken(userId, category));
    return {
      page: `${this.appUrl}/unsubscribe?token=${token}`,
      oneClick: `${this.apiPublicUrl}/email/unsubscribe?token=${token}`,
    };
  }

  /** Apply an unsubscribe. Security, billing and legal notices cannot be turned off. */
  async unsubscribe(token: string, widenTo?: 'all'): Promise<{ category: UnsubscribeCategory } | null> {
    const verified = this.verifyUnsubscribeToken(token);
    if (!verified) return null;
    // Any valid link of this person may widen to "all optional emails" (only ever turns mail off).
    const parsed = widenTo ? { ...verified, category: widenTo } : verified;
    const user = await this.store.findUserById(parsed.userId);
    if (!user) return null;
    const current = await this.store.getEmailPreferences(parsed.userId);
    const all = parsed.category === 'all';
    await this.store.upsertEmailPreferences(parsed.userId, {
      domainRegistrationOn: all || parsed.category === 'domain' ? false : current.domainRegistrationOn,
      dnsAndSslAlertsOn: all || parsed.category === 'dns' ? false : current.dnsAndSslAlertsOn,
      productUpdatesOn: all || parsed.category === 'product' ? false : current.productUpdatesOn,
      ...(current.loginAlertsOn !== undefined ? { loginAlertsOn: current.loginAlertsOn } : {}),
    });
    return { category: parsed.category };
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

  renderEmailLayout(input: EmailLayoutInput): string {
    const layout: EmailLayoutKind = input.layout ?? 'L2';
    const badge = LAYOUT_BADGES[layout];
    const noticeId =
      input.noticeId ??
      `ZD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const INK = '#252820';
    const LIME = '#D8EC36';
    const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

    const preheaderBlock = input.preheader
      ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${esc(input.preheader)}</div>`
      : '';

    // Only the kinds that ask for attention show a label; the others stay quiet.
    const showBadge = layout === 'L1' || layout === 'L3' || layout === 'L4';
    const badgeBlock = showBadge
      ? `<div style="margin:0 0 14px;"><span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${badge.bg};color:${badge.color};font-size:11px;font-weight:700;">${esc(badge.label)}</span></div>`
      : '';
    const leadBlock = input.lead ? `<p style="margin:0 0 6px;font-size:18px;line-height:26px;color:#e4e4e7;">${esc(input.lead)}</p>` : '';

    const receiptBlock = input.receipt
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 4px;">
          ${input.receipt.items
            .map(
              (it) => `<tr>
              <td style="padding:6px 0 14px;font-size:16px;line-height:22px;color:${INK};font-weight:600;">${esc(it.label)}${
                it.note ? `<div style="font-weight:400;font-size:14px;color:#525252;">${esc(it.note)}</div>` : ''
              }</td>
              <td align="right" valign="top" style="padding:6px 0 14px;font-size:16px;line-height:22px;color:${INK};">${esc(it.amount)}</td>
            </tr>`,
            )
            .join('')}
          <tr><td colspan="2" style="border-top:2px solid ${INK};font-size:0;line-height:0;height:14px;">&nbsp;</td></tr>
          <tr>
            <td style="font-size:16px;font-weight:700;color:${INK};">${esc(input.receipt.totalLabel ?? 'Total paid')}</td>
            <td align="right" style="font-size:30px;line-height:36px;font-weight:700;color:${INK};">${esc(input.receipt.total)}</td>
          </tr>
          ${input.receipt.totalNote ? `<tr><td colspan="2" style="padding-top:2px;font-size:13px;color:#525252;">${esc(input.receipt.totalNote)}</td></tr>` : ''}
        </table>`
      : '';

    const detailRows =
      input.details && input.details.length > 0
        ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:${input.receipt ? '18px' : '20px'} 0 0;border-collapse:collapse;">
             ${input.details
               .map(
                 (row, idx) => `<tr>
                   <td valign="top" style="padding:13px 12px 13px 0;font-size:14px;color:#525252;${idx > 0 || input.receipt ? 'border-top:1px solid #e9e9e7;' : ''}">${esc(row.label)}</td>
                   <td valign="top" style="padding:13px 0 13px 12px;font-size:${row.mono ? '12' : '15'}px;line-height:20px;color:${INK};${row.mono ? 'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all;' : ''}${idx > 0 || input.receipt ? 'border-top:1px solid #e9e9e7;' : ''}">${esc(row.value)}</td>
                 </tr>`,
               )
               .join('')}
           </table>`
        : '';

    const infoBlock = input.infoBox
      ? `<div style="margin:22px 0 0;padding:16px 18px;background:#f5f5ee;border-radius:10px;">
           <div style="font-size:16px;font-weight:700;color:${INK};">${esc(input.infoBox.title)}</div>
           <div style="margin-top:6px;font-size:14px;line-height:21px;color:#525252;">${esc(input.infoBox.body)}</div>
         </div>`
      : '';

    const linksBlock =
      input.links && input.links.length > 0
        ? `${input.linksHeading ? `<h2 style="margin:30px 0 4px;font-size:19px;line-height:26px;font-weight:700;color:${INK};">${esc(input.linksHeading)}</h2>` : ''}
           <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
             ${input.links
               .map(
                 (l, idx) => `<tr><td style="padding:14px 0;${idx > 0 ? 'border-top:1px solid #e9e9e7;' : ''}">
                   <a href="${esc(l.url)}" style="font-size:16px;font-weight:700;color:${INK};text-decoration:none;border-bottom:3px solid ${LIME};">${esc(l.label)}</a>
                   ${l.description ? `<div style="margin-top:6px;font-size:14px;line-height:21px;color:#525252;">${esc(l.description)}</div>` : ''}
                 </td></tr>`,
               )
               .join('')}
           </table>`
        : '';

    const ctaBlock =
      input.ctaLabel && input.ctaUrl
        ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 4px;">
             <tr>
               <td align="center" style="background:${LIME};border-radius:8px;">
                 <a href="${esc(input.ctaUrl)}" style="display:block;min-height:48px;line-height:48px;padding:0 22px;font-size:16px;font-weight:700;color:${INK};text-decoration:none;text-align:center;">
                   ${esc(input.ctaLabel)}
                 </a>
               </td>
             </tr>
           </table>
           ${
             input.secondaryLabel && input.secondaryUrl
               ? `<p style="margin:14px 0 0;text-align:center;"><a href="${esc(input.secondaryUrl)}" style="font-size:15px;font-weight:600;color:${INK};text-decoration:underline;">${esc(input.secondaryLabel)}</a></p>`
               : ''
           }`
        : '';

    const noticeBlock = input.securityNotice
      ? `<p style="margin:22px 0 0;padding:12px 14px;background:#f4f4f5;border-radius:8px;font-size:13px;line-height:19px;color:#525252;">
           ${esc(input.securityNotice)}
         </p>`
      : '';

    const prefsLink = input.isOptional
      ? `<div style="margin-top:8px;"><a href="${UNSUBSCRIBE_PLACEHOLDER}" style="color:#3f6212;text-decoration:underline;">Unsubscribe</a>` +
        ` &middot; <a href="${esc(`${this.appUrl}/account?tab=notifications`)}" style="color:#3f6212;text-decoration:underline;">Manage email preferences</a></div>`
      : '';

    const companyLine = [this.companyAddress, this.taxId ? `Tax ID ${this.taxId}` : ''].filter(Boolean).map(esc).join(' &middot; ');

    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f5f4;font-family:${FONT};color:${INK};">
  ${preheaderBlock}
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:0;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;">
          <tr>
            <td style="background:${INK};padding:26px 24px 30px;">
              <div style="font-size:18px;font-weight:700;color:#ffffff;letter-spacing:-0.01em;margin:0 0 30px;">
                <span style="color:${LIME};">://</span> Zoiko Domains
              </div>
              ${badgeBlock}
              ${leadBlock}
              <h1 style="margin:0;font-size:32px;line-height:38px;font-weight:700;color:#ffffff;word-break:break-word;">${esc(input.heading)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 24px 8px;">
              ${ctaBlock}
              <div style="margin:${ctaBlock ? '28px' : '0'} 0 0;font-size:16px;line-height:24px;color:#3f3f46;">
                ${input.bodyHtml}
              </div>
              <div style="margin-top:${receiptBlock ? '26px' : '0'};">${receiptBlock}</div>
              ${detailRows}
              ${infoBlock}
              ${linksBlock}
              ${noticeBlock}
            </td>
          </tr>
          <tr>
            <td style="padding:22px 24px 30px;font-size:13px;line-height:20px;color:#525252;">
              <div style="border-top:1px solid #e9e9e7;padding-top:20px;font-size:15px;line-height:22px;color:${INK};">Something not right? <a href="${esc(`${this.appUrl}/support`)}" style="color:${INK};font-weight:700;text-decoration:underline;">Contact support</a>${input.receipt ? ' and quote your order ID' : ''}.</div>
              <div style="margin-top:16px;font-size:12px;color:#737373;">We will never ask for your password or full card number by email. Open ${esc(this.appUrl)} directly if unsure.</div>
              <div style="margin-top:12px;font-size:12px;color:#737373;">Zoiko Domains is a service of Zoiko Tech Inc.${companyLine ? ', ' + companyLine : ''}. Notice ID: <span style="font-family:ui-monospace,monospace;">${esc(noticeId)}</span></div>
              ${prefsLink}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  private renderZoikoEmailLayout(input: EmailLayoutInput): string {
    return this.renderEmailLayout(input);
  }

  private async dispatch(input: {
    userId?: string | null;
    to: string;
    eventKey: EmailEventKey;
    subject: string;
    html: string;
    text: string;
    attachments?: Array<{ filename: string; content: Buffer }>;
    throwOnFailure?: boolean;
    /** Where a reply goes. Defaults to our support address. */
    replyTo?: string;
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

    // Optional emails carry a working unsubscribe link and the one-click header
    // (CAN-SPAM / PECR, and Gmail/Yahoo bulk-sender rules).
    const category = OPTIONAL_EVENT_CATEGORY[input.eventKey];
    let html = input.html;
    let text = input.text;
    let headers: Record<string, string> | undefined;
    if (category && input.userId) {
      const urls = this.unsubscribeUrls(input.userId, category);
      html = html.split(UNSUBSCRIBE_PLACEHOLDER).join(esc(urls.page));
      text = `${text}\n\nUnsubscribe: ${urls.page}`;
      headers = {
        'List-Unsubscribe': `<${urls.oneClick}>, <mailto:${this.replyTo}?subject=unsubscribe>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      };
    } else {
      html = html.split(UNSUBSCRIBE_PLACEHOLDER).join(esc(`${this.appUrl}/account?tab=notifications`));
    }

    try {
      const result = await this.transport.send({
        from: this.from,
        to: input.to,
        replyTo: input.replyTo ?? this.replyTo,
        subject: input.subject,
        html,
        text,
        ...(headers ? { headers } : {}),
        ...(input.attachments ? { attachments: input.attachments } : {}),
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
        await this.store
          .enqueueEmailOutbox({
            userId: input.userId ?? null,
            recipient: input.to,
            eventKey: input.eventKey,
            subject: input.subject,
            html: input.html,
            text: input.text,
            lastError: result.error,
            nextAttemptAt: new Date(Date.now() + 2 * 60_000).toISOString(),
          })
          .catch(() => undefined);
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
      await this.store
        .enqueueEmailOutbox({
          userId: input.userId ?? null,
          recipient: input.to,
          eventKey: input.eventKey,
          subject: input.subject,
          html: input.html,
          text: input.text,
          lastError: msg,
          nextAttemptAt: new Date(Date.now() + 2 * 60_000).toISOString(),
        })
        .catch(() => undefined);
    }
  }

  /**
   * Drains due pending items from `email_outbox` with exponential backoff and dead-lettering
   * once `maxAttempts` is reached.
   */
  async processOutbox(
    now: Date = new Date(),
    limit = 25,
  ): Promise<{ sent: number; retried: number; deadLettered: number }> {
    if (!this.transport) return { sent: 0, retried: 0, deadLettered: 0 };
    const due = await this.store.listDueEmailOutbox(now.toISOString(), limit);
    let sent = 0;
    let retried = 0;
    let deadLettered = 0;

    for (const item of due) {
      try {
        const result = await this.transport.send({
          from: this.from,
          to: item.recipient,
          replyTo: this.replyTo,
          subject: item.subject,
          html: item.html,
          text: item.text,
        });
        if (!result.error) {
          await this.store.markEmailOutboxSent(item.outboxId);
          await this.store
            .recordEmailDelivery({
              userId: item.userId,
              recipient: item.recipient,
              eventKey: item.eventKey,
              subject: item.subject,
              status: 'SENT',
              providerId: result.id,
            })
            .catch(() => undefined);
          sent++;
          continue;
        }
        const nextAttempts = item.attempts + 1;
        const isDead = nextAttempts >= item.maxAttempts;
        const backoffMs = Math.min(60, Math.pow(2, nextAttempts)) * 60_000;
        await this.store.rescheduleEmailOutbox({
          outboxId: item.outboxId,
          attempts: nextAttempts,
          nextAttemptAt: new Date(now.getTime() + backoffMs).toISOString(),
          lastError: result.error,
          deadLetter: isDead,
        });
        if (isDead) deadLettered++;
        else retried++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unknown email error';
        const nextAttempts = item.attempts + 1;
        const isDead = nextAttempts >= item.maxAttempts;
        const backoffMs = Math.min(60, Math.pow(2, nextAttempts)) * 60_000;
        await this.store.rescheduleEmailOutbox({
          outboxId: item.outboxId,
          attempts: nextAttempts,
          nextAttemptAt: new Date(now.getTime() + backoffMs).toISOString(),
          lastError: msg,
          deadLetter: isDead,
        });
        if (isDead) deadLettered++;
        else retried++;
      }
    }
    return { sent, retried, deadLettered };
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
      layout: 'L1',
      preheader: actionLine,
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

  /** Zoiko Mail: confirm a new recovery email for a mailbox. */
  async sendMailboxRecoveryVerifyEmail(input: { to: string; address: string; code: string }): Promise<void> {
    const actionLine = `Enter this 6-digit code in Zoiko Domains to use this address as the recovery email for ${input.address}:`;
    const bodyHtml = `<p style="margin:0 0 16px;">${esc(actionLine)}</p>
      <div style="padding:14px 18px;background:#f4f4f5;border:1px solid #e5e5e5;border-radius:8px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:26px;font-weight:700;letter-spacing:6px;color:#171717;">
        ${esc(input.code)}
      </div>
      <p style="margin:14px 0 0;font-size:13px;color:#525252;">This code expires in 10 minutes.</p>`;
    const html = this.renderZoikoEmailLayout({
      layout: 'L1',
      preheader: actionLine,
      heading: 'Confirm your recovery email',
      bodyHtml,
      securityNotice: "If you didn't expect this, ignore this email. Nothing changes unless the code is entered.",
    });
    const text = `${actionLine}\n\n${input.code}\n\nThis code expires in 10 minutes.\nIf you didn't expect this, ignore this email.\n\nZoiko Mail`;
    await this.dispatch({
      userId: null,
      to: input.to,
      eventKey: 'auth.password_reset_otp',
      subject: `Confirm the recovery email for ${input.address}`,
      html,
      text,
    });
  }

  /** Zoiko Mail: forgotten mailbox password, code sent to the mailbox's recovery email. */
  async sendMailboxResetCodeEmail(input: { to: string; address: string; code: string }): Promise<void> {
    const actionLine = `Enter this 6-digit code on the Zoiko Mail sign-in page to reset the password of ${input.address}:`;
    const bodyHtml = `<p style="margin:0 0 16px;">${esc(actionLine)}</p>
      <div style="padding:14px 18px;background:#f4f4f5;border:1px solid #e5e5e5;border-radius:8px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:26px;font-weight:700;letter-spacing:6px;color:#171717;">
        ${esc(input.code)}
      </div>
      <p style="margin:14px 0 0;font-size:13px;color:#525252;">This code expires in 10 minutes.</p>`;
    const html = this.renderZoikoEmailLayout({
      layout: 'L1',
      preheader: actionLine,
      heading: 'Reset your mailbox password',
      bodyHtml,
      securityNotice: "If you didn't request this, ignore this email. Your password stays the same.",
    });
    const text = `${actionLine}\n\n${input.code}\n\nThis code expires in 10 minutes.\nIf you didn't request this, ignore this email.\n\nZoiko Mail`;
    await this.dispatch({
      userId: null,
      to: input.to,
      eventKey: 'auth.password_reset_otp',
      subject: `Reset the password of ${input.address}`,
      html,
      text,
    });
  }

  async sendPasswordChangedEmail(input: {
    to: string;
    name: string;
    userId?: string;
  }): Promise<void> {
    const subject = 'Your Zoiko Domains password was changed';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">Your Zoiko Domains account password has been updated. All other active sessions have been signed out for your protection.</p>`;

    const html = this.renderZoikoEmailLayout({
      layout: 'L4',
      preheader: 'Your Zoiko Domains account password has been updated.',
      heading: 'Password updated',
      bodyHtml,
      ctaLabel: 'Review activity',
      ctaUrl: `${this.appUrl}/account?tab=security`,
      securityNotice: 'If this was not you, open your account directly and secure it immediately.',
    });

    const text = `Hi ${input.name || 'there'},\n\nYour Zoiko Domains account password has been updated. Review activity at ${this.appUrl}/account?tab=security.`;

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
    deviceName?: string;
    location?: string;
    userId?: string;
  }): Promise<void> {
    if (input.userId) {
      const prefs = await this.store.getEmailPreferences(input.userId).catch(() => null);
      if (prefs && prefs.loginAlertsOn === false) {
        return;
      }
    }
    const subject = 'Admin sign-in alert — Zoiko Domains';
    const maskedDevice = input.deviceName || 'Recognized browser';
    const maskedLoc = input.location || 'Protected location';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'Admin')},</p>
      <p style="margin:0;">An administrator sign-in was recorded on your Zoiko Domains account. If this was not you, open your account directly and revoke sessions immediately.</p>`;

    const html = this.renderZoikoEmailLayout({
      layout: 'L4',
      preheader: `Administrator sign-in recorded from ${maskedDevice}.`,
      heading: 'Administrator sign-in alert',
      bodyHtml,
      details: [
        { label: 'Time', value: input.timestamp, mono: true },
        { label: 'Device', value: maskedDevice },
        { label: 'Location', value: maskedLoc },
      ],
      ctaLabel: 'Review activity',
      ctaUrl: `${this.appUrl}/account?tab=security`,
      securityNotice: 'If this was not you, open your account directly and revoke active sessions.',
    });

    const text = `Hi ${input.name || 'Admin'},\n\nAn administrator sign-in was recorded at ${input.timestamp} from ${maskedDevice} (${maskedLoc}).`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'auth.admin_login_alert',
      subject,
      html,
      text,
    });
  }

  async sendCustomerLoginAlertEmail(input: {
    to: string;
    name: string;
    timestamp: string;
    deviceName?: string;
    location?: string;
    userId?: string;
  }): Promise<void> {
    const maskedDevice = input.deviceName || 'Web Browser';
    const maskedLoc = input.location || 'Location unavailable';
    const subject = 'New device sign-in — Zoiko Domains';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">A new sign-in was recorded on your Zoiko Domains account. If this was not you, open your account directly and secure it.</p>`;

    const html = this.renderZoikoEmailLayout({
      layout: 'L4',
      preheader: `New sign-in from ${maskedDevice} (${maskedLoc}).`,
      heading: 'New device sign-in',
      bodyHtml,
      details: [
        { label: 'Time', value: input.timestamp, mono: true },
        { label: 'Device', value: maskedDevice },
        { label: 'Location', value: maskedLoc },
      ],
      ctaLabel: 'Review activity',
      ctaUrl: `${this.appUrl}/account?tab=security`,
      securityNotice: 'If this was not you, open your account directly and change your password.',
    });

    const text = `New sign-in on Zoiko Domains at ${input.timestamp} from ${maskedDevice} (${maskedLoc}). Review activity at ${this.appUrl}/account?tab=security.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'auth.customer_login_alert',
      subject,
      html,
      text,
    });
  }

  async sendTotpStatusEmail(input: {
    to: string;
    name: string;
    enabled: boolean;
    timestamp: string;
    userId?: string;
  }): Promise<void> {
    const statusText = input.enabled ? 'enabled' : 'disabled';
    const subject = `Two-factor authentication ${statusText} — Zoiko Domains`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">Authenticator app two-factor authentication was <strong>${esc(statusText)}</strong> on your Zoiko Domains account.</p>`;

    const html = this.renderZoikoEmailLayout({
      layout: 'L4',
      preheader: `Two-factor authentication was ${statusText} on your account.`,
      heading: `Two-factor authentication ${statusText}`,
      bodyHtml,
      details: [
        { label: 'Method', value: 'Authenticator App (TOTP)' },
        { label: 'Status', value: input.enabled ? 'Enabled' : 'Disabled' },
        { label: 'Time', value: input.timestamp, mono: true },
      ],
      ctaLabel: 'Review activity',
      ctaUrl: `${this.appUrl}/account?tab=security`,
      securityNotice: 'If this was not you, open your account directly and secure it immediately.',
    });

    const text = `Two-factor authentication was ${statusText} on your Zoiko Domains account at ${input.timestamp}. Review activity at ${this.appUrl}/account?tab=security.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'security.totp_updated',
      subject,
      html,
      text,
    });
  }

  async sendSessionRevokedEmail(input: {
    to: string;
    name: string;
    deviceName: string;
    timestamp: string;
    userId?: string;
  }): Promise<void> {
    const subject = 'Device session signed out — Zoiko Domains';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">A signed-in session was revoked from your account security settings.</p>`;

    const html = this.renderZoikoEmailLayout({
      layout: 'L4',
      preheader: `Session revoked for ${input.deviceName}.`,
      heading: 'Device session signed out',
      bodyHtml,
      details: [
        { label: 'Device', value: input.deviceName },
        { label: 'Time', value: input.timestamp, mono: true },
      ],
      ctaLabel: 'Review activity',
      ctaUrl: `${this.appUrl}/account?tab=security`,
      securityNotice: 'If this was not you, open your account directly and update your password.',
    });

    const text = `A device session (${input.deviceName}) was signed out at ${input.timestamp}. Review activity at ${this.appUrl}/account?tab=security.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'security.session_revoked',
      subject,
      html,
      text,
    });
  }

  async sendProfileUpdatedEmail(input: {
    to: string;
    name: string;
    timestamp: string;
    userId?: string;
  }): Promise<void> {
    const subject = 'Account profile details updated — Zoiko Domains';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">Your Zoiko Domains account contact and billing profile details were updated.</p>`;

    const html = this.renderZoikoEmailLayout({
      layout: 'L4',
      preheader: 'Your Zoiko Domains profile details were updated.',
      heading: 'Account profile updated',
      bodyHtml,
      details: [{ label: 'Time', value: input.timestamp, mono: true }],
      ctaLabel: 'Review activity',
      ctaUrl: `${this.appUrl}/account?tab=profile`,
      securityNotice: 'If this was not you, open your account directly and secure it immediately.',
    });

    const text = `Your Zoiko Domains profile details were updated at ${input.timestamp}. Review at ${this.appUrl}/account?tab=profile.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'account.profile_updated',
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
    /** Optional extras. Each one is shown only when it is given. */
    taxFormatted?: string;
    paidOn?: Date;
    paidWith?: string;
    paidUntil?: Date | null;
    renewalFormatted?: string;
  }): Promise<void> {
    const subject = `Receipt for ${input.domainName} — Zoiko Domains`;
    const firstName = (input.name || '').trim().split(/\s+/)[0] || 'there';
    const longDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const term = `${input.years} year${input.years === 1 ? '' : 's'}`;
    const orderUrl = `${this.appUrl}/billing/orders/${input.orderId}`;
    const details: EmailDetailRow[] = [];
    if (input.paidOn) details.push({ label: 'Paid on', value: longDate(input.paidOn) });
    if (input.paidWith) details.push({ label: 'Paid with', value: input.paidWith });
    if (input.name) details.push({ label: 'Billed to', value: input.name });
    details.push({ label: 'Order ID', value: input.orderId, mono: true });

    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: `Thank you for your order for ${input.domainName}.`,
      lead: `Thank you, ${firstName}. We've received your payment for`,
      heading: input.domainName,
      bodyHtml: '',
      ctaLabel: 'View order',
      ctaUrl: orderUrl,
      secondaryLabel: 'Download PDF receipt',
      secondaryUrl: orderUrl,
      receipt: {
        items: [{ label: input.domainName, note: `Domain registration, ${term}`, amount: input.totalFormatted }],
        total: input.totalFormatted,
        ...(input.taxFormatted ? { totalNote: `Includes ${input.taxFormatted} tax` } : {}),
      },
      details,
      ...(input.paidUntil
        ? {
            infoBox: {
              title: `Paid until ${longDate(input.paidUntil)}`,
              body: input.renewalFormatted
                ? `Renewal is ${input.renewalFormatted} a year. We'll email you a reminder before it's due.`
                : "We'll email you a reminder before it's due.",
            },
          }
        : {}),
      linksHeading: 'Put your domain to work',
      links: [
        { label: 'Connect a website', url: `${this.appUrl}/builder`, description: "Point your domain at a site you already have, or one you're building." },
        { label: 'Set up email', url: `${this.appUrl}/dashboard`, description: `Use your own address at ${input.domainName}.` },
        { label: 'Check your contact details', url: `${this.appUrl}/dashboard`, description: 'If we ask you to verify your email address, do it within 15 days. Unverified domains can be suspended.' },
      ],
    });

    const text = [
      `Thank you, ${firstName}. We've received your payment for ${input.domainName}.`,
      `Domain registration, ${term}`,
      `Total paid: ${input.totalFormatted}${input.taxFormatted ? ` (includes ${input.taxFormatted} tax)` : ''}`,
      input.paidOn ? `Paid on: ${longDate(input.paidOn)}` : '',
      input.paidWith ? `Paid with: ${input.paidWith}` : '',
      `Status: ${input.paymentStatus}`,
      `Order ID: ${input.orderId}`,
      input.paidUntil ? `Paid until: ${longDate(input.paidUntil)}` : '',
      `View your order and download the PDF receipt: ${orderUrl}`,
    ]
      .filter(Boolean)
      .join('\n');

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
      <p style="margin:0;">Your domain renewal has been confirmed. You can view your invoice and download a PDF receipt below.</p>`;

    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: `Your domain renewal for ${input.domainName} has been confirmed.`,
      heading: 'Domain renewal receipt',
      bodyHtml,
      details: [
        { label: 'Domain', value: input.domainName, mono: true },
        { label: 'Renewed for', value: `${input.years} year(s)` },
        { label: 'Total paid', value: input.totalFormatted, mono: true },
        { label: 'Payment status', value: input.paymentStatus },
        { label: 'Order ID', value: input.orderId, mono: true },
      ],
      ctaLabel: 'View Order & PDF Receipt',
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
    orderId?: string;
    userId?: string;
  }): Promise<void> {
    const subject = `Payment update for ${input.domainName} — Zoiko Domains`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">We could not complete the order for <strong>${esc(input.domainName)}</strong>. Any pending authorization hold has been released.</p>`;

    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: `Any pending authorization hold for ${input.domainName} has been released.`,
      heading: 'Payment hold released',
      bodyHtml,
      details: [
        { label: 'Domain', value: input.domainName, mono: true },
        { label: 'Payment status', value: 'Hold released (Not charged)' },
        { label: 'Reason', value: input.reason },
      ],
      ctaLabel: 'View Refunds & Credits',
      ctaUrl: input.orderId
        ? `${this.appUrl}/billing/orders/${input.orderId}`
        : `${this.appUrl}/billing/orders?tab=refunds`,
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

  async sendRefundIssuedEmail(input: {
    to: string;
    name: string;
    domainName: string;
    totalFormatted: string;
    orderId: string;
    reason?: string;
    userId?: string;
  }): Promise<void> {
    const subject = `Refund issued for ${input.domainName} — Zoiko Domains`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">A refund has been issued to your original payment method. Please allow 5–10 business days for it to appear on your statement.</p>`;

    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: `Refund issued for ${input.domainName} (${input.totalFormatted}).`,
      heading: 'Payment refunded',
      bodyHtml,
      details: [
        { label: 'Domain', value: input.domainName, mono: true },
        { label: 'Refund amount', value: input.totalFormatted, mono: true },
        { label: 'Order ID', value: input.orderId, mono: true },
        ...(input.reason ? [{ label: 'Reason', value: input.reason }] : []),
      ],
      ctaLabel: 'View Order',
      ctaUrl: `${this.appUrl}/billing/orders/${input.orderId}`,
    });

    const text = `Refund issued for ${input.domainName} (${input.totalFormatted}). Order ID: ${input.orderId}.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'billing.refund_issued',
      subject,
      html,
      text,
    });
  }

  /** A copy of an invoice or credit note, sent again at the customer's request (PDF attached). */
  async sendInvoiceCopyEmail(input: {
    to: string;
    name: string;
    domainName: string;
    documentLabel: string;
    documentNumber: string;
    orderId: string;
    pdf: { filename: string; bytes: Uint8Array };
    userId?: string;
  }): Promise<void> {
    const subject = `${input.documentLabel} ${input.documentNumber} for ${input.domainName} — Zoiko Domains`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">As requested, here is a copy of your ${esc(input.documentLabel.toLowerCase())}. It is attached to this email and always available from your order page.</p>`;
    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: `${input.documentLabel} ${input.documentNumber} for ${input.domainName}.`,
      heading: `Your ${input.documentLabel.toLowerCase()}`,
      bodyHtml,
      details: [
        { label: 'Document', value: input.documentNumber, mono: true },
        { label: 'Domain', value: input.domainName, mono: true },
      ],
      ctaLabel: 'View Order',
      ctaUrl: `${this.appUrl}/billing/orders/${input.orderId}`,
    });
    const text = `${input.documentLabel} ${input.documentNumber} for ${input.domainName} is attached. You can also download it from ${this.appUrl}/billing/orders/${input.orderId}.`;
    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'billing.invoice_copy',
      subject,
      html,
      text,
      attachments: [{ filename: input.pdf.filename, content: Buffer.from(input.pdf.bytes) }],
      throwOnFailure: true,
    });
  }

  async sendAutoRenewPaymentFailedEmail(input: {
    to: string;
    name: string;
    domainName: string;
    expiresAt: string;
    detail: string;
    domainId: string;
    userId?: string;
  }): Promise<void> {
    const expiryDate = new Date(input.expiresAt).toDateString();
    const subject = `Action required: Automatic renewal failed for ${input.domainName}`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">We could not complete automatic renewal for <strong>${esc(input.domainName)}</strong>. Update your payment method or renew manually before expiration to keep your domain active.</p>`;

    const html = this.renderZoikoEmailLayout({
      layout: 'L1',
      preheader: `Automatic renewal failed for ${input.domainName}. Renew manually before ${expiryDate}.`,
      heading: 'Auto-renewal payment failed',
      bodyHtml,
      details: [
        { label: 'Domain', value: input.domainName, mono: true },
        { label: 'Expiration date', value: expiryDate },
        { label: 'Issue', value: input.detail },
      ],
      ctaLabel: 'Review Payment & Renewals',
      ctaUrl: `${this.appUrl}/renewals`,
      securityNotice: 'If your domain is not renewed before its expiration date, website and email services may be interrupted.',
    });

    const text = `Automatic renewal failed for ${input.domainName} (${input.detail}). Renew manually before ${expiryDate} at ${this.appUrl}/renewals.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'billing.autorenew_payment_failed',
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
      layout: 'L2',
      preheader: `${input.domainName} is now active in your Zoiko Domains portfolio.`,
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
      | 'security.domain_locked'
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
      layout: 'L4',
      preheader: `Security alert for ${input.domainName}: ${input.actionTitle}.`,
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
      layout: 'L2',
      preheader: input.summary,
      heading: 'DNS settings updated',
      bodyHtml,
      ctaLabel: 'View DNS & Security',
      ctaUrl: `${this.appUrl}/dns-security?domainId=${encodeURIComponent(input.domainId)}`,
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

  /** Email plan changes the owner must know about: activation, ending, deletion, domain expiry. */
  async sendMailPlanNoticeEmail(input: { userId: string; to: string; name: string; heading: string; summary: string }): Promise<void> {
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">${esc(input.summary)}</p>`;
    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: input.summary,
      heading: input.heading,
      bodyHtml,
      ctaLabel: 'Open Email',
      ctaUrl: `${this.appUrl}/email?tab=billing`,
      isOptional: false,
    });
    await this.dispatch({
      userId: input.userId,
      to: input.to,
      eventKey: 'billing.mail_plan_notice',
      subject: input.heading,
      html,
      text: `${input.heading}\n\n${input.summary}\n\n${this.appUrl}/email?tab=billing`,
    });
  }

  /** A payment or plan notice for Zalfie: receipt, failed renewal, plan offline, refund. */
  async sendZalfieNoticeEmail(input: { userId: string; to: string; name: string; heading: string; summary: string }): Promise<void> {
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">${esc(input.summary)}</p>`;
    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: input.summary,
      heading: input.heading,
      bodyHtml,
      ctaLabel: 'View billing',
      ctaUrl: `${this.appUrl}/zalfie/billing`,
      isOptional: false,
    });
    await this.dispatch({
      userId: input.userId,
      to: input.to,
      eventKey: 'billing.zalfie_notice',
      subject: input.heading,
      html,
      text: `${input.heading}\n\n${input.summary}\n\n${this.appUrl}/zalfie/billing`,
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
      <p style="margin:0;">Look for an email titled "verify your email address" from Zoiko Domains (no-reply@zoikodomains.com) (check spam), and click the link inside. Contact support if you cannot find it.</p>`;
    const html = this.renderZoikoEmailLayout({
      heading: 'Verify your domain contact email',
      bodyHtml,
      ctaLabel: 'View domains',
      ctaUrl: `${this.appUrl}/domains`,
    });
    const text = `Verify the contact email for ${input.domainName}${input.deadline ? ` by ${input.deadline}` : ''} or the registry may suspend it. Look for the verification email from Zoiko Domains (no-reply@zoikodomains.com).`;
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
    renewalQuoteFormatted?: string;
    autoRenewEnabled?: boolean;
    milestoneLabel?: string;
  }): Promise<void> {
    const expired = input.daysLeft < 0;
    const daysPast = Math.abs(input.daysLeft);
    const subject = expired
      ? `Urgent: ${input.domainName} expired ${daysPast} day(s) ago`
      : input.daysLeft === 0
        ? `Action required: ${input.domainName} expires today`
        : `Action required: ${input.domainName} expires in ${input.daysLeft} day(s)`;

    const heading = expired
      ? input.milestoneLabel ?? 'Domain expired — renewal required'
      : 'Domain renewal reminder';

    const bodyHtml = expired
      ? `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">Your domain <strong>${esc(input.domainName)}</strong> expired on <strong>${esc(new Date(input.expiresAt).toDateString())}</strong> (${esc(String(daysPast))} day(s) ago). Renew or contact support immediately before the redemption cutoff.</p>`
      : `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">Your domain <strong>${esc(input.domainName)}</strong> is scheduled to expire on <strong>${esc(new Date(input.expiresAt).toDateString())}</strong> (${esc(String(input.daysLeft))} day(s) remaining).</p>`;

    const details: Array<{ label: string; value: string; mono?: boolean }> = [
      { label: 'Domain', value: input.domainName, mono: true },
      { label: 'Expiration date', value: new Date(input.expiresAt).toDateString() },
      expired
        ? { label: 'Status', value: `Expired (${daysPast} day(s) past)` }
        : { label: 'Days remaining', value: String(input.daysLeft) },
    ];
    if (input.renewalQuoteFormatted) {
      details.push({ label: 'Current renewal quote', value: input.renewalQuoteFormatted, mono: true });
    }
    if (input.autoRenewEnabled !== undefined) {
      details.push({ label: 'Auto-renew', value: input.autoRenewEnabled ? 'Enabled' : 'Disabled' });
    }

    const html = this.renderZoikoEmailLayout({
      layout: 'L3',
      preheader: expired
        ? `${input.domainName} expired ${daysPast} day(s) ago.`
        : `${input.domainName} expires in ${input.daysLeft} day(s).`,
      heading,
      bodyHtml,
      details,
      ctaLabel: 'Review renewal',
      ctaUrl: `${this.appUrl}/renewals`,
    });

    const text = expired
      ? `${input.domainName} expired on ${input.expiresAt} (${daysPast} day(s) ago). Visit ${this.appUrl}/renewals to renew.`
      : `${input.domainName} expires on ${input.expiresAt} (${input.daysLeft} day(s) remaining). Visit ${this.appUrl}/renewals to renew.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'domain.expiring_reminder',
      subject,
      html,
      text,
    });
  }

  /** Annual ICANN WDRP reminder for the registrant to verify WHOIS contact details. */
  async sendAnnualWhoisReminderEmail(input: {
    to: string;
    name: string;
    domainName: string;
    registrantEmail: string;
    domainId: string;
    userId?: string;
  }): Promise<void> {
    const subject = `Annual WHOIS contact reminder for ${input.domainName}`;
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">ICANN requires domain registrants to review their WHOIS contact information each year. Please verify that the contact details for <strong>${esc(input.domainName)}</strong> are accurate and up to date.</p>`;

    const html = this.renderEmailLayout({
      layout: 'L1',
      preheader: `Annual reminder to review WHOIS contact details for ${input.domainName}.`,
      heading: 'Annual WHOIS contact review',
      bodyHtml,
      details: [
        { label: 'Domain', value: input.domainName, mono: true },
        { label: 'Registrant email', value: input.registrantEmail, mono: true },
      ],
      ctaLabel: 'Review domain contacts',
      ctaUrl: `${this.appUrl}/domains/${encodeURIComponent(input.domainId)}`,
    });

    const text = `Annual WHOIS reminder for ${input.domainName} (registrant: ${input.registrantEmail}). Review contacts at ${this.appUrl}/domains/${input.domainId}.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'registrant.annual_whois_reminder',
      subject,
      html,
      text,
    });
  }

  /** Confirmation sent when a customer submits a support or abuse ticket (L2). */
  async sendSupportTicketReceivedEmail(input: {
    to: string;
    name: string;
    reference: string;
    category: string;
    domainName?: string | null;
    subject: string;
    userId?: string;
  }): Promise<void> {
    const isAbuse = input.category === 'abuse';
    const emailSubject = isAbuse
      ? `Abuse report received (${input.reference}) — Zoiko Domains`
      : `Support request received (${input.reference}) — Zoiko Domains`;

    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">We have received your ${isAbuse ? 'abuse report' : 'support request'} and our team will review it shortly. Use reference <strong>${esc(input.reference)}</strong> in any follow-up.</p>`;

    const details: Array<{ label: string; value: string; mono?: boolean }> = [
      { label: 'Reference', value: input.reference, mono: true },
      { label: 'Category', value: input.category },
      ...(input.domainName ? [{ label: 'Domain', value: input.domainName, mono: true }] : []),
      { label: 'Subject', value: input.subject },
      { label: 'Status', value: 'OPEN' },
    ];

    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: `${isAbuse ? 'Abuse report' : 'Support request'} ${input.reference} received.`,
      heading: isAbuse ? 'Abuse report received' : 'Support request received',
      bodyHtml,
      details,
      ctaLabel: 'View support requests',
      ctaUrl: `${this.appUrl}/support?tab=requests`,
    });

    const text = `${isAbuse ? 'Abuse report' : 'Support request'} ${input.reference} received (${input.category}): ${input.subject}. View at ${this.appUrl}/support?tab=requests.`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: 'support.ticket_created',
      subject: emailSubject,
      html,
      text,
    });
  }

  /**
   * A visitor's message from the contact form of a published website, sent to the website's owner.
   * The visitor's address is only the reply-to (never the sender), and line breaks are already removed from it.
   */
  async sendWebsiteContactMessageEmail(input: {
    userId: string;
    to: string;
    domainName: string;
    visitorName: string;
    visitorEmail: string;
    message: string;
    reportUrl?: string;
  }): Promise<void> {
    const notice =
      `A visitor sent this through the contact form on ${input.domainName}. Zoiko Domains has not checked it. Reply to this email to answer them.` +
      (input.reportUrl ? ` If it is spam or abuse, report it at ${input.reportUrl}` : '');
    const html = this.renderZoikoEmailLayout({
      layout: 'L6',
      preheader: `New message from ${input.visitorName} on ${input.domainName}`,
      heading: 'New message from your website',
      bodyHtml: `<p style="margin:0;white-space:pre-wrap;">${esc(input.message)}</p>`,
      details: [
        { label: 'Website', value: input.domainName, mono: true },
        { label: 'From', value: input.visitorName },
        { label: 'Reply to', value: input.visitorEmail, mono: true },
      ],
      securityNotice: notice,
    });
    await this.dispatch({
      userId: input.userId,
      to: input.to,
      eventKey: 'site.contact_message',
      subject: `New message from your website ${input.domainName}`,
      html,
      text: `New message on ${input.domainName}\nFrom: ${input.visitorName} <${input.visitorEmail}>\n\n${input.message}\n\n${notice}`,
      replyTo: input.visitorEmail,
    });
  }

  /** Acknowledges a public abuse report to whoever sent it (no account needed). */
  async sendAbuseReportAcknowledgement(input: {
    to: string;
    name: string | null;
    reference: string;
    domainName: string;
    category: string;
  }): Promise<void> {
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0 0 12px;">Thank you for your report. Our abuse team reviews every report, and we may contact you if we need more information.</p>
      <p style="margin:0;">Quote reference <strong>${esc(input.reference)}</strong> if you write to us about it.</p>`;
    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: `Abuse report ${input.reference} received.`,
      heading: 'Abuse report received',
      bodyHtml,
      details: [
        { label: 'Reference', value: input.reference, mono: true },
        { label: 'Domain', value: input.domainName, mono: true },
        { label: 'Category', value: input.category },
      ],
      ctaLabel: 'Abuse policy',
      ctaUrl: `${this.appUrl}/abuse`,
    });
    await this.dispatch({
      userId: null,
      to: input.to,
      eventKey: 'abuse.report_received',
      subject: `Abuse report received (${input.reference}) — Zoiko Domains`,
      html,
      text: `We received your abuse report ${input.reference} about ${input.domainName} (${input.category}). Our abuse team reviews every report.`,
    });
  }

  /** Tells a customer their account was suspended or reactivated by Zoiko support. */
  async sendAccountStatusEmail(input: {
    userId: string;
    to: string;
    name: string | null;
    suspended: boolean;
  }): Promise<void> {
    const heading = input.suspended ? 'Your account has been suspended' : 'Your account has been reactivated';
    const lead = input.suspended
      ? 'Your Zoiko Domains account has been suspended and you have been signed out of all devices. You will not be able to sign in until the account is reactivated. Your domains stay registered.'
      : 'Your Zoiko Domains account has been reactivated. You can sign in again as usual.';
    const more = input.suspended
      ? 'If you think this is a mistake, or want to know more, please reply to this email or contact support and we will help.'
      : 'If you did not expect this, or notice anything unusual on your account, please contact support right away.';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0 0 12px;">${lead}</p>
      <p style="margin:0;">${more}</p>`;
    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: heading + '.',
      heading,
      bodyHtml,
      details: [{ label: 'Status', value: input.suspended ? 'Suspended' : 'Active' }],
      ctaLabel: input.suspended ? 'Contact support' : 'Sign in',
      ctaUrl: input.suspended ? `${this.appUrl}/support` : `${this.appUrl}/login`,
    });
    await this.dispatch({
      userId: input.userId,
      to: input.to,
      eventKey: 'account.status_changed',
      subject: `${heading} — Zoiko Domains`,
      html,
      text: `${lead}\n\n${more}`,
    });
  }

  /** Tells the reporter how their abuse report was resolved. */
  async sendAbuseReportOutcomeEmail(input: {
    to: string;
    name: string | null;
    reference: string;
    domainName: string;
    actioned: boolean;
    note: string | null;
  }): Promise<void> {
    const headline = input.actioned ? 'Action taken on your abuse report' : 'Update on your abuse report';
    const lead = input.actioned
      ? 'Thank you for your report. We reviewed it and have taken action on the domain.'
      : 'Thank you for your report. We reviewed it carefully and are not able to take action on this domain at this time.';
    const noteHtml = input.note ? `<p style="margin:12px 0 0;white-space:pre-wrap;">${esc(input.note)}</p>` : '';
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;">${lead}</p>${noteHtml}
      <p style="margin:12px 0 0;">Quote reference <strong>${esc(input.reference)}</strong> if you write to us about it.</p>`;
    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: `${headline} (${input.reference}).`,
      heading: headline,
      bodyHtml,
      details: [
        { label: 'Reference', value: input.reference, mono: true },
        { label: 'Domain', value: input.domainName, mono: true },
        { label: 'Outcome', value: input.actioned ? 'Action taken' : 'No action needed' },
      ],
      ctaLabel: 'Abuse policy',
      ctaUrl: `${this.appUrl}/abuse`,
    });
    await this.dispatch({
      userId: null,
      to: input.to,
      eventKey: 'abuse.report_outcome',
      subject: `${headline} (${input.reference}) — Zoiko Domains`,
      html,
      text: `${lead}${input.note ? `\n\n${input.note}` : ''}\n\nReference: ${input.reference} (${input.domainName}).`,
    });
  }

  /** Alerts the abuse team inbox about a new public report. */
  async sendAbuseReportAlert(input: {
    to: string;
    reference: string;
    domainName: string;
    category: string;
    reporterEmail: string;
    reporterType: string;
    domainManaged: boolean;
    description: string;
    evidenceUrls: string[];
  }): Promise<void> {
    const urgent = input.reporterType === 'law_enforcement';
    const bodyHtml = `<p style="margin:0 0 12px;">${urgent ? '<strong>Law enforcement report: respond within 24 hours.</strong> ' : ''}A new abuse report was submitted.</p>
      <p style="margin:0;white-space:pre-wrap;">${esc(input.description)}</p>`;
    const html = this.renderZoikoEmailLayout({
      layout: 'L2',
      preheader: `${input.reference}: ${input.category} on ${input.domainName}`,
      heading: urgent ? 'Urgent abuse report' : 'New abuse report',
      bodyHtml,
      details: [
        { label: 'Reference', value: input.reference, mono: true },
        { label: 'Domain', value: input.domainName, mono: true },
        { label: 'Registered with us', value: input.domainManaged ? 'Yes' : 'No' },
        { label: 'Category', value: input.category },
        { label: 'Reporter', value: `${input.reporterEmail} (${input.reporterType})` },
        ...input.evidenceUrls.map((u, i) => ({ label: `Evidence ${i + 1}`, value: u })),
      ],
      ctaLabel: 'Open abuse queue',
      ctaUrl: `${this.appUrl}/admin?tab=abuse`,
    });
    await this.dispatch({
      userId: null,
      to: input.to,
      eventKey: 'abuse.report_alert',
      subject: `${urgent ? '[URGENT] ' : ''}Abuse report ${input.reference}: ${input.category} on ${input.domainName}`,
      html,
      text: `${input.reference}: ${input.category} on ${input.domainName} from ${input.reporterEmail} (${input.reporterType}). Managed by us: ${input.domainManaged ? 'yes' : 'no'}.\n\n${input.description}\n\n${input.evidenceUrls.join('\n')}`,
    });
  }

  /** Operational uptime or error alert sent to ops/admin recipients. */
  async sendSystemAlert(input: {
    to: string;
    subject: string;
    detail: string;
  }): Promise<void> {
    const html = this.renderZoikoEmailLayout({
      layout: 'L6',
      preheader: input.subject,
      heading: input.subject,
      bodyHtml: `<p style="margin:0;white-space:pre-wrap;">${esc(input.detail)}</p>`,
      details: [
        { label: 'Time (UTC)', value: new Date().toISOString(), mono: true },
      ],
      ctaLabel: 'Open Monitoring',
      ctaUrl: `${this.appUrl}/admin?tab=monitoring`,
    });
    await this.dispatch({
      userId: null,
      to: input.to,
      eventKey: 'incident.notice',
      subject: input.subject,
      html,
      text: `${input.subject}\n\n${input.detail}`,
    });
  }

  /** Incident, legal, or support ticket resolution notice using L6 layout. */
  async sendIncidentOrTicketNoticeEmail(input: {
    to: string;
    name: string;
    eventKey: 'support.ticket_updated' | 'incident.notice';
    subject: string;
    heading: string;
    summary: string;
    serviceLabel: string;
    reference: string;
    status?: string;
    deadline?: string | null;
    ctaLabel?: string;
    ctaUrl?: string;
    userId?: string;
  }): Promise<void> {
    const bodyHtml = `<p style="margin:0 0 12px;">Hi ${esc(input.name || 'there')},</p>
      <p style="margin:0;white-space:pre-wrap;">${esc(input.summary)}</p>`;

    const details: Array<{ label: string; value: string; mono?: boolean }> = [
      { label: 'Service / Topic', value: input.serviceLabel },
      { label: 'Reference', value: input.reference, mono: true },
    ];
    if (input.status) {
      details.push({ label: 'Status', value: input.status });
    }
    if (input.deadline) {
      details.push({ label: 'Deadline', value: input.deadline, mono: true });
    }

    const ctaUrl = input.ctaUrl ?? `${this.appUrl}/support?tab=requests`;
    const html = this.renderZoikoEmailLayout({
      layout: 'L6',
      preheader: input.summary,
      heading: input.heading,
      bodyHtml,
      details,
      ctaLabel: input.ctaLabel ?? 'View notice',
      ctaUrl,
    });

    const text = `${input.heading} (${input.reference}): ${input.summary}${input.status ? ` Status: ${input.status}.` : ''} ${ctaUrl}`;

    await this.dispatch({
      userId: input.userId ?? null,
      to: input.to,
      eventKey: input.eventKey,
      subject: input.subject,
      html,
      text,
    });
  }

  getTemplatePreviews(): Array<{
    id: EmailLayoutKind;
    name: string;
    subject: string;
    html: string;
  }> {
    return [
      {
        id: 'L1',
        name: 'L1 · Action required',
        subject: 'Verify your Zoiko Domains account',
        html: this.renderEmailLayout({
          layout: 'L1',
          preheader: 'Confirm your email address before the verification code expires.',
          heading: 'Verify your email address',
          bodyHtml: `<p style="margin:0 0 12px;">Hello,</p>
            <p style="margin:0 0 16px;">Enter this 6-digit verification code to finish setting up your Zoiko Domains account:</p>
            <div style="padding:14px 18px;background:#f4f4f5;border:1px solid #e5e5e5;border-radius:8px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:26px;font-weight:700;letter-spacing:6px;color:#252820;">482910</div>`,
          details: [{ label: 'Expires in', value: '10 minutes' }],
          ctaLabel: 'Verify email',
          ctaUrl: `${this.appUrl}/signup`,
          securityNotice: "If you didn't request this, ignore this email.",
          noticeId: 'ZD-PREVIEW-L1',
        }),
      },
      {
        id: 'L2',
        name: 'L2 · Transaction confirmation',
        subject: 'example.com is now registered — Zoiko Domains',
        html: this.renderEmailLayout({
          layout: 'L2',
          preheader: 'Registration is confirmed for example.com.',
          heading: 'Your domain is registered',
          bodyHtml: `<p style="margin:0 0 12px;">Hello,</p>
            <p style="margin:0;">Registration is confirmed. Your domain is now active in your Zoiko Domains portfolio.</p>`,
          details: [
            { label: 'Domain', value: 'example.com', mono: true },
            { label: 'Term', value: '1 year' },
            { label: 'Total paid', value: '$14.99', mono: true },
            { label: 'Payment status', value: 'CAPTURED' },
          ],
          ctaLabel: 'Manage domain',
          ctaUrl: `${this.appUrl}/domains`,
          noticeId: 'ZD-PREVIEW-L2',
        }),
      },
      {
        id: 'L3',
        name: 'L3 · Renewal / expiry warning',
        subject: 'Action required: example.com expires in 7 day(s)',
        html: this.renderEmailLayout({
          layout: 'L3',
          preheader: 'example.com expires in 7 day(s).',
          heading: 'Domain renewal reminder',
          bodyHtml: `<p style="margin:0 0 12px;">Hello,</p>
            <p style="margin:0;">Your domain <strong>example.com</strong> is approaching expiration. Review your renewal settings to keep your domain active.</p>`,
          details: [
            { label: 'Domain', value: 'example.com', mono: true },
            { label: 'Expiration date', value: 'Dec 15, 2027' },
            { label: 'Current renewal quote', value: '$16.99 / yr', mono: true },
            { label: 'Auto-renew', value: 'Enabled' },
          ],
          ctaLabel: 'Review renewal',
          ctaUrl: `${this.appUrl}/renewals`,
          noticeId: 'ZD-PREVIEW-L3',
        }),
      },
      {
        id: 'L4',
        name: 'L4 · Security alert',
        subject: 'Security alert: New device sign-in',
        html: this.renderEmailLayout({
          layout: 'L4',
          preheader: 'A new sign-in was recorded on your Zoiko Domains account.',
          heading: 'New device sign-in detected',
          bodyHtml: `<p style="margin:0 0 12px;">Hello,</p>
            <p style="margin:0;">A sign-in was recorded on your Zoiko Domains account. If this was not you, open your account directly and revoke active sessions.</p>`,
          details: [
            { label: 'Device', value: 'Chrome on Windows' },
            { label: 'Location', value: 'Hyderabad, IN' },
            { label: 'Time', value: 'Dec 8, 2026, 14:05 UTC', mono: true },
          ],
          ctaLabel: 'Review activity',
          ctaUrl: `${this.appUrl}/account?tab=security`,
          securityNotice: 'If this was not you, change your password and lock your domains immediately.',
          noticeId: 'ZD-PREVIEW-L4',
        }),
      },
      {
        id: 'L5',
        name: 'L5 · Portfolio digest',
        subject: 'Your Zoiko Domains portfolio summary — December 2026',
        html: this.renderEmailLayout({
          layout: 'L5',
          preheader: 'Monthly summary of active domains and upcoming renewals.',
          heading: 'Your portfolio report',
          bodyHtml: `<p style="margin:0 0 12px;">Hello,</p>
            <p style="margin:0;">Here is a summary of your workspace domains and upcoming renewal deadlines.</p>`,
          details: [
            { label: 'Active domains', value: '12' },
            { label: 'Auto-renew enabled', value: '11' },
            { label: 'Upcoming renewals (30d)', value: '1' },
          ],
          ctaLabel: 'View report',
          ctaUrl: `${this.appUrl}/overview`,
          noticeId: 'ZD-PREVIEW-L5',
          isOptional: true,
        }),
      },
      {
        id: 'L6',
        name: 'L6 · Incident / legal notice',
        subject: 'Important update: Scheduled registry maintenance',
        html: this.renderEmailLayout({
          layout: 'L6',
          preheader: 'Scheduled maintenance notice for .com/.net registry operations.',
          heading: 'Important update',
          bodyHtml: `<p style="margin:0 0 12px;">Hello,</p>
            <p style="margin:0;">Planned upstream registry maintenance is scheduled. Active DNS resolution will not be interrupted; domain registrations and updates may experience brief delays during the window.</p>`,
          details: [
            { label: 'Service', value: 'Registry Provisioning' },
            { label: 'Reference', value: 'INC-2026-1208', mono: true },
            { label: 'Window', value: 'Dec 10, 2026, 02:00–03:00 UTC' },
          ],
          ctaLabel: 'View status',
          ctaUrl: `${this.appUrl}/status`,
          noticeId: 'ZD-PREVIEW-L6',
        }),
      },
    ];
  }
}
