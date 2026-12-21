import { deflateRawSync } from 'node:zlib';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Build a standard ZIP archive from an array of { name, data } entries using Node's built-in zlib. */
export function buildZipArchive(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const compressed = deflateRawSync(entry.data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed
    localHeader.writeUInt16LE(0, 6); // Flags
    localHeader.writeUInt16LE(8, 8); // Compression: deflate
    localHeader.writeUInt16LE(0, 10); // Mod time
    localHeader.writeUInt16LE(0, 12); // Mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra length

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory signature
    centralHeader.writeUInt16LE(20, 4); // Version made by
    centralHeader.writeUInt16LE(20, 6); // Version needed
    centralHeader.writeUInt16LE(0, 8); // Flags
    centralHeader.writeUInt16LE(8, 10); // Compression: deflate
    centralHeader.writeUInt16LE(0, 12); // Mod time
    centralHeader.writeUInt16LE(0, 14); // Mod date
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra length
    centralHeader.writeUInt16LE(0, 32); // Comment length
    centralHeader.writeUInt16LE(0, 34); // Disk number
    centralHeader.writeUInt16LE(0, 36); // Internal attrs
    centralHeader.writeUInt32LE(0, 38); // External attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
  eocd.writeUInt16LE(0, 4); // Disk number
  eocd.writeUInt16LE(0, 6); // Start disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // Comment length

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function safeText(value: unknown): string {
  if (value === null || value === undefined) return 'N/A';
  return String(value).replace(/[^\x20-\x7E]/g, '?');
}

/** Render a system-generated PDF summary of the dispute evidence pack. */
export async function buildEvidencePdf(pack: {
  generatedAt: string;
  generatedBy: string;
  customer: { email: string; name: string } | null;
  order: {
    orderId: string;
    domainName: string;
    orderType?: string;
    totalMinor: number;
    taxMinor?: number;
    currency: string;
    paymentState: string;
    fulfillmentState: string;
    stripePaymentIntentId?: string | null;
    consentVersion: string;
    acceptedAt: string;
    createdAt: string;
    updatedAt: string;
  };
  operation: {
    action: string;
    state: string;
    reason?: string | null;
    years?: number;
    createdAt: string;
    updatedAt: string;
  } | null;
  termsAccepted: Array<{ acceptedAt?: string; ipAddress?: string | null; userAgent?: string | null; version?: string }>;
  termsSummary: string[];
  domainNow: { name: string; state: string; expiresAt: string | null; transferLockUntil: string | null } | null;
  registrarLive: unknown;
  stripeLive: unknown;
  auditTrail: Array<{ createdAt: string; action: string; actorEmail: string }>;
  domainActivity: Array<{ createdAt: string; action: string; detail?: unknown }>;
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 44;
  const maxWidth = pageWidth - margin * 2;

  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (needed: number) => {
    if (y - needed < margin) {
      page = pdf.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  const drawHeading = (text: string) => {
    ensureSpace(26);
    y -= 10;
    page.drawText(safeText(text), { x: margin, y, size: 12, font: bold, color: rgb(0.09, 0.1, 0.08) });
    y -= 16;
  };

  const drawLine = (text: string, isBold = false) => {
    const usedFont = isBold ? bold : font;
    const fontSize = 9.5;
    const rawWords = safeText(text).split(' ');
    // Break any single token wider than maxWidth into chunks so nothing overflows the right margin.
    const tokens: string[] = [];
    for (const w of rawWords) {
      if (usedFont.widthOfTextAtSize(w, fontSize) <= maxWidth) {
        tokens.push(w);
      } else {
        let chunk = '';
        for (const ch of w) {
          const next = chunk + ch;
          if (usedFont.widthOfTextAtSize(next, fontSize) > maxWidth && chunk) {
            tokens.push(chunk);
            chunk = ch;
          } else {
            chunk = next;
          }
        }
        if (chunk) tokens.push(chunk);
      }
    }

    let line = '';
    for (const token of tokens) {
      const candidate = line ? `${line} ${token}` : token;
      if (usedFont.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
        ensureSpace(14);
        page.drawText(line, { x: margin, y, size: fontSize, font: usedFont, color: rgb(0.2, 0.2, 0.2) });
        y -= 13;
        line = token;
      } else {
        line = candidate;
      }
    }
    if (line) {
      ensureSpace(14);
      page.drawText(line, { x: margin, y, size: fontSize, font: usedFont, color: rgb(0.2, 0.2, 0.2) });
      y -= 13;
    }
  };

  page.drawText('ZOIKO DOMAINS - DISPUTE EVIDENCE PACK', {
    x: margin,
    y,
    size: 15,
    font: bold,
    color: rgb(0.09, 0.1, 0.08),
  });
  y -= 18;
  drawLine(`System-Generated Document | Generated At (UTC): ${pack.generatedAt}`, true);
  drawLine(`Generated By: ${pack.generatedBy}`);
  y -= 6;

  drawHeading('1. Order & Payment Summary');
  drawLine(`Order ID: ${pack.order.orderId}`);
  drawLine(`Domain: ${pack.order.domainName} (${pack.order.orderType ?? 'REGISTER'})`);
  drawLine(`Amount: ${((pack.order.totalMinor + (pack.order.taxMinor ?? 0)) / 100).toFixed(2)} ${pack.order.currency}`);
  drawLine(`Payment State: ${pack.order.paymentState} | Fulfillment State: ${pack.order.fulfillmentState}`);
  drawLine(`Stripe Payment Intent: ${pack.order.stripePaymentIntentId ?? 'N/A'}`);
  drawLine(`Order Created: ${pack.order.createdAt} | Last Updated: ${pack.order.updatedAt}`);

  drawHeading('2. Customer & Consent Proof');
  drawLine(`Customer: ${pack.customer ? `${pack.customer.name} <${pack.customer.email}>` : 'N/A'}`);
  drawLine(`Terms Consent Version: ${pack.order.consentVersion} | Accepted At: ${pack.order.acceptedAt}`);
  for (const c of pack.termsAccepted.slice(0, 5)) {
    drawLine(`- Acceptance record: ${c.acceptedAt ?? 'N/A'} | IP: ${c.ipAddress ?? 'N/A'}`);
  }
  for (const term of pack.termsSummary) {
    drawLine(`- ${term}`);
  }

  drawHeading('3. Fulfillment, Registrar & Live Status');
  if (pack.operation) {
    drawLine(`Operation: ${pack.operation.action} (${pack.operation.state}) | Updated: ${pack.operation.updatedAt}`);
    if (pack.operation.reason) drawLine(`Reason: ${pack.operation.reason}`);
  }
  if (pack.domainNow) {
    drawLine(`Domain State: ${pack.domainNow.state} | Expires: ${pack.domainNow.expiresAt ?? 'N/A'}`);
    if (pack.domainNow.transferLockUntil) drawLine(`Transfer Lock Until: ${pack.domainNow.transferLockUntil}`);
  }
  if (typeof pack.registrarLive === 'string') {
    drawLine(`Registrar Live: ${pack.registrarLive}`);
  } else if (pack.registrarLive && typeof pack.registrarLive === 'object') {
    const reg = pack.registrarLive as Record<string, unknown>;
    drawLine(`Registrar Live: Status=${safeText(reg.status ?? 'active')}, Locked=${safeText(reg.locked)}, AutoRenew=${safeText(reg.autorenew)}`);
    if (Array.isArray(reg.nameservers)) {
      drawLine(`Nameservers: ${reg.nameservers.map(safeText).join(', ')}`);
    }
    if (reg.expiresAt) drawLine(`Registrar Expires At: ${safeText(reg.expiresAt)}`);
  }

  if (typeof pack.stripeLive === 'string') {
    drawLine(`Stripe Live: ${pack.stripeLive}`);
  } else if (pack.stripeLive && typeof pack.stripeLive === 'object') {
    const st = pack.stripeLive as Record<string, unknown>;
    drawLine(`Stripe Live Status: ${safeText(st.status)}`);
    if (typeof st.amountCapturedMinor === 'number') {
      drawLine(`Stripe Captured: ${(st.amountCapturedMinor / 100).toFixed(2)} ${pack.order.currency}`);
    }
    if (typeof st.amountRefundedMinor === 'number') {
      drawLine(`Stripe Refunded: ${(st.amountRefundedMinor / 100).toFixed(2)} ${pack.order.currency}`);
    }
    if (st.chargeId) drawLine(`Stripe Charge ID: ${safeText(st.chargeId)}`);
    if (st.receiptNumber) drawLine(`Stripe Receipt #: ${safeText(st.receiptNumber)}`);
    if (st.receiptUrl) drawLine(`Stripe Receipt URL: ${safeText(st.receiptUrl)}`);
    if (st.failureMessage) drawLine(`Stripe Failure Reason: ${safeText(st.failureMessage)}`);
  }

  drawHeading('4. Timestamped Audit Trail');
  if (pack.auditTrail.length === 0) {
    drawLine('No audit entries recorded for this order.');
  } else {
    for (const entry of pack.auditTrail.slice(0, 25)) {
      drawLine(`[${entry.createdAt}] ${entry.action} by ${entry.actorEmail}`);
    }
  }

  if (pack.domainActivity.length > 0) {
    drawHeading('5. Timestamped Domain Activity');
    for (const act of pack.domainActivity.slice(0, 20)) {
      drawLine(`[${act.createdAt}] ${act.action}`);
    }
  }

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}
