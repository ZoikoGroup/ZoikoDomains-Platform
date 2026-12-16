import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { formatMoneyMinor } from '@zoiko/shared';

/** Loose shape of the admin customer detail (what GET /v1/admin/customers/:id returns). */
export interface CustomerReportData {
  customer: Record<string, unknown>;
  domains: Array<Record<string, unknown>>;
  orders: Array<Record<string, unknown>>;
  tickets: Array<Record<string, unknown>>;
  abuseReports: Array<Record<string, unknown>>;
}

const W = 595;
const H = 842;
const M = 40;
const INK = rgb(0.09, 0.09, 0.09);
const MUTED = rgb(0.45, 0.45, 0.45);
const LINE = rgb(0.88, 0.88, 0.88);
const GREEN = rgb(0.25, 0.38, 0.07);

const str = (v: unknown): string => (v === null || v === undefined || v === '' ? '-' : String(v));
const date = (v: unknown): string => (v ? new Date(String(v)).toISOString().slice(0, 10) : '-');
const yn = (v: unknown): string => (v ? 'Yes' : 'No');
/** Standard PDF fonts only cover WinAnsi; replace anything else so drawing never throws. */
const safe = (s: string): string => s.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?');

export async function buildCustomerReportPdf(data: CustomerReportData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const c = data.customer;

  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - M;

  const ensure = (need: number) => {
    if (y - need < M + 20) {
      page = pdf.addPage([W, H]);
      y = H - M;
    }
  };
  const fit = (text: string, f: PDFFont, size: number, maxW: number): string => {
    let t = safe(text);
    while (t.length > 1 && f.widthOfTextAtSize(t, size) > maxW) t = t.slice(0, -1);
    return t;
  };
  const text = (t: string, x: number, size = 10, f: PDFFont = font, color = INK, maxW = W - M - x) => {
    page.drawText(fit(t, f, size, maxW), { x, y, size, font: f, color });
  };

  const section = (title: string, count?: number) => {
    ensure(50);
    y -= 14;
    text(count === undefined ? title : `${title} (${count})`, M, 13, bold, GREEN);
    y -= 6;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINE });
    y -= 14;
  };

  const fields = (pairs: Array<[string, unknown]>) => {
    const colW = (W - 2 * M) / 2;
    for (let i = 0; i < pairs.length; i += 2) {
      ensure(30);
      for (let j = 0; j < 2; j++) {
        const p = pairs[i + j];
        if (!p) continue;
        const x = M + j * colW;
        text(p[0], x, 8, font, MUTED, colW - 10);
        y -= 11;
        text(str(p[1]), x, 10, font, INK, colW - 10);
        y += 11;
      }
      y -= 28;
    }
  };

  const table = (cols: Array<{ h: string; w: number }>, rows: string[][], empty: string) => {
    if (rows.length === 0) {
      text(empty, M, 10, font, MUTED);
      y -= 14;
      return;
    }
    const head = () => {
      ensure(30);
      let x = M;
      for (const col of cols) {
        text(col.h, x, 8, bold, MUTED, col.w - 6);
        x += col.w;
      }
      y -= 6;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: LINE });
      y -= 12;
    };
    head();
    for (const row of rows) {
      if (y - 16 < M + 20) {
        page = pdf.addPage([W, H]);
        y = H - M;
        head();
      }
      let x = M;
      row.forEach((cell, i) => {
        text(cell, x, 9, font, INK, cols[i]!.w - 6);
        x += cols[i]!.w;
      });
      y -= 15;
    }
  };

  // Header
  text('Zoiko Domains - Customer report', M, 18, bold, INK);
  y -= 16;
  text(`Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. Confidential - for internal use.`, M, 9, font, MUTED);
  y -= 26;
  text(str(c.displayName), M, 15, bold, INK);
  y -= 15;
  text(`Customer ID ${str(c.customerId)}  |  ${str(c.email)}`, M, 10, font, MUTED);
  y -= 6;

  section('Profile');
  fields([
    ['Full name', [c.firstName, c.lastName].filter(Boolean).join(' ') || c.displayName],
    ['Email', c.email],
    ['Mobile number', c.phone],
    ['Secondary phone', c.secondaryPhone],
    ['Username', c.username],
    ['Account type', c.accountType],
    ['Company', c.companyName],
    ['Tax ID', c.taxId],
    ['Address', [c.addressLine, c.city, c.stateRegion, c.postalCode, c.country].filter(Boolean).join(', ')],
    ['Currency', c.defaultCurrency],
    ['Email verified', yn(c.emailVerified)],
    ['Two-factor', c.twoFactorEnabled ? `On (${str(c.twoFactorMethod)})` : 'Off'],
    ['Joined', date(c.createdAt)],
    ['Workspace ID', c.tenantId],
  ]);

  section('Domains purchased', data.domains.length);
  table(
    [
      { h: 'DOMAIN', w: 200 },
      { h: 'STATUS', w: 90 },
      { h: 'EXPIRES', w: 80 },
      { h: 'AUTO-RENEW', w: 70 },
      { h: 'LOCK', w: 40 },
      { h: 'PRIVACY', w: 35 },
    ],
    data.domains.map((d) => [
      str(d.nameULabel ?? d.nameALabel),
      str(d.lifecycleState),
      date(d.expiresAt),
      yn(d.autoRenew),
      yn(d.registrarLock),
      yn(d.privacyEnabled),
    ]),
    'No domains purchased.',
  );

  section('Orders', data.orders.length);
  table(
    [
      { h: 'DATE', w: 65 },
      { h: 'DOMAIN', w: 150 },
      { h: 'TYPE', w: 65 },
      { h: 'YRS', w: 30 },
      { h: 'TOTAL', w: 75 },
      { h: 'PAYMENT', w: 65 },
      { h: 'FULFILMENT', w: 65 },
    ],
    data.orders.map((o) => [
      date(o.createdAt),
      str(o.domainName),
      str(o.orderType),
      str(o.years),
      formatMoneyMinor(Number(o.totalMinor ?? 0) + Number(o.taxMinor ?? 0), String(o.currency ?? 'USD')),
      str(o.paymentState),
      str(o.fulfillmentState),
    ]),
    'No orders.',
  );

  section('Support tickets', data.tickets.length);
  table(
    [
      { h: 'REFERENCE', w: 110 },
      { h: 'SUBJECT', w: 255 },
      { h: 'STATUS', w: 80 },
      { h: 'OPENED', w: 70 },
    ],
    data.tickets.map((t) => [str(t.reference), str(t.subject), str(t.status), date(t.createdAt)]),
    'No support tickets.',
  );

  section('Abuse reports filed', data.abuseReports.length);
  table(
    [
      { h: 'REFERENCE', w: 110 },
      { h: 'DOMAIN', w: 150 },
      { h: 'CATEGORY', w: 100 },
      { h: 'STATUS', w: 85 },
      { h: 'FILED', w: 70 },
    ],
    data.abuseReports.map((r) => [str(r.reference), str(r.domainName), str(r.category), str(r.status), date(r.createdAt)]),
    'No abuse reports filed.',
  );

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    p.drawText(`Page ${i + 1} of ${pages.length}`, { x: W - M - 60, y: 20, size: 8, font, color: MUTED });
  });
  return pdf.save();
}
