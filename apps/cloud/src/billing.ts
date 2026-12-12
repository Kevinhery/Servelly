/**
 * F17.12 — tarifs, mentions légales et factures des abonnements Servelly
 * (règles validées par Nygma le 2026-12-12, calculs dans `@restokasa/core`).
 * Les factures sont en ajout seul : vendeur, client et lignes y sont figés.
 */
import { desc, eq, inArray, sql } from 'drizzle-orm';
import PDFDocument from 'pdfkit';
import {
  creditTotals,
  invoiceNumber,
  invoiceTotals,
  periodPrice,
  uuidv7,
  VAT_RATE_BP,
  type InvoiceKind,
  type InvoiceTotals,
} from '@restokasa/core';
import type {
  AdminQuoteResponse,
  Company,
  InvoiceSummary,
  LicensedModule,
} from '@restokasa/shared';
import type { CloudDb } from './db';
import { CloudAppError } from './errors';
import { invoice, price, setting } from './schema';

type Tx = Parameters<Parameters<CloudDb['transaction']>[0]>[0];

const COMPANY_KEY = 'company';

/** Mentions d'exemple, à remplacer dans la console (onglet Tarifs) */
export const SAMPLE_COMPANY: Company = {
  name: 'Servelly (exemple)',
  address: 'Avenue de l’exemple 1, Gombe, Kinshasa, RDC',
  rccm: 'CD/KNG/RCCM/00-X-00000',
  idNat: '01-0000-X00000X',
  nif: 'A0000000X',
  phone: '+243 000 000 000',
  email: 'contact@servelly.example',
};

export const MODULE_NAMES: Record<LicensedModule, string> = {
  table: 'Servelly Table',
  bar: 'Servelly Bar',
  stay: 'Servelly Stay',
};

export async function getCompany(db: CloudDb | Tx): Promise<{ company: Company; sample: boolean }> {
  const [row] = await db.select().from(setting).where(eq(setting.key, COMPANY_KEY));
  if (!row) return { company: SAMPLE_COMPANY, sample: true };
  return { company: JSON.parse(row.valueJson) as Company, sample: false };
}

export async function setCompany(db: CloudDb | Tx, company: Company, at: Date) {
  const valueJson = JSON.stringify(company);
  await db
    .insert(setting)
    .values({ key: COMPANY_KEY, valueJson, updatedAt: at })
    .onConflictDoUpdate({ target: setting.key, set: { valueJson, updatedAt: at } });
}

export async function listPrices(db: CloudDb | Tx) {
  return db.select().from(price).orderBy(price.key);
}

export interface InvoiceLine {
  label: string;
  months: number;
  monthlyHtCents: number;
  totalHtCents: number;
  /** Tarif annuel : `monthlyHtCents` porte alors le prix des 12 mois */
  yearly?: boolean;
}

export interface Buyer {
  accountName: string;
  email: string;
  establishmentName: string;
  reference: string;
  /** Lot C — coordonnées de l'entreprise cliente, figées sur la facture (absentes avant) */
  legalName?: string | null;
  address?: string | null;
  city?: string | null;
  taxId?: string | null;
  rccm?: string | null;
  idNat?: string | null;
}

/** Lot C — bloc « Client » d'une facture, d'après l'établissement au moment de l'émission */
export function buyerOf(
  acc: { name: string; email: string },
  est: {
    id: string;
    name: string;
    legalName: string | null;
    address: string | null;
    city: string | null;
    taxId: string | null;
    rccm: string | null;
    idNat: string | null;
  },
  reference: string,
): Buyer {
  return {
    accountName: acc.name,
    email: acc.email,
    establishmentName: est.name,
    reference,
    legalName: est.legalName,
    address: est.address,
    city: est.city,
    taxId: est.taxId,
    rccm: est.rccm,
    idNat: est.idNat,
  };
}

/** Lignes du bloc « Client » de la facture PDF */
export function buyerLines(b: Buyer): string[] {
  const ids = [
    b.rccm ? `RCCM : ${b.rccm}` : null,
    b.idNat ? `Id. Nat. : ${b.idNat}` : null,
    b.taxId ? `NIF : ${b.taxId}` : null,
  ].filter((x): x is string => x !== null);
  return [
    b.legalName ?? b.accountName,
    ...(b.legalName ? [`À l'attention de ${b.accountName}`] : []),
    ...(b.address ? b.address.split('\n') : []),
    ...(b.city ? [b.city] : []),
    b.email,
    `${b.establishmentName} (${b.reference})`,
    ...ids,
  ];
}

/**
 * Règle 5 — numéro suivant sans trou, sous verrou exclusif : à appeler dans
 * la transaction qui crée le coupon (ou l'annule).
 */
export async function createInvoice(
  tx: Tx,
  input: {
    kind: InvoiceKind;
    at: Date;
    accountId: string;
    establishmentId: string;
    couponId: string | null;
    creditOf: string | null;
    totals: InvoiceTotals;
    discountReason: string | null;
    paymentRef: string | null;
    lines: InvoiceLine[];
    seller: Company;
    buyer: Buyer;
    adminId: string | null;
  },
) {
  await tx.execute(sql`LOCK TABLE invoice IN EXCLUSIVE MODE`);
  const year = input.at.getUTCFullYear();
  const [last] = await tx
    .select({ max: sql<number | null>`max(${invoice.seq})` })
    .from(invoice)
    .where(sql`${invoice.kind} = ${input.kind} and ${invoice.year} = ${year}`);
  const seq = Number(last?.max ?? 0) + 1;
  const row = {
    id: uuidv7(),
    number: invoiceNumber(input.kind, year, seq),
    kind: input.kind,
    year,
    seq,
    issuedAt: input.at,
    accountId: input.accountId,
    establishmentId: input.establishmentId,
    couponId: input.couponId,
    creditOf: input.creditOf,
    currency: 'USD',
    grossHtCents: input.totals.grossHtCents,
    discountCents: input.totals.discountCents,
    discountReason: input.discountReason,
    htCents: input.totals.htCents,
    vatRateBp: VAT_RATE_BP,
    vatCents: input.totals.vatCents,
    ttcCents: input.totals.ttcCents,
    paymentRef: input.paymentRef,
    linesJson: JSON.stringify(input.lines),
    sellerJson: JSON.stringify(input.seller),
    buyerJson: JSON.stringify(input.buyer),
    adminId: input.adminId,
  };
  await tx.insert(invoice).values(row);
  return row;
}

/** Règle 6 — avoir de la facture d'un coupon annulé (rien si pas de facture ou déjà annulée) */
export async function creditCouponInvoice(
  tx: Tx,
  input: { couponId: string; at: Date; reason: string; adminId: string },
) {
  const rows = await tx.select().from(invoice).where(eq(invoice.couponId, input.couponId));
  const original = rows.find((r) => r.kind === 'invoice');
  if (!original || rows.some((r) => r.kind === 'credit')) return null;
  const totals = creditTotals({
    grossHtCents: original.grossHtCents,
    discountCents: original.discountCents,
    htCents: original.htCents,
    vatCents: original.vatCents,
    ttcCents: original.ttcCents,
  });
  const lines = (JSON.parse(original.linesJson) as InvoiceLine[]).map((l) => ({
    ...l,
    label: `Annulation : ${l.label}`,
    monthlyHtCents: -l.monthlyHtCents,
    totalHtCents: -l.totalHtCents,
  }));
  return createInvoice(tx, {
    kind: 'credit',
    at: input.at,
    accountId: original.accountId,
    establishmentId: original.establishmentId,
    couponId: input.couponId,
    creditOf: original.id,
    totals,
    discountReason: input.reason,
    paymentRef: original.paymentRef,
    lines,
    // Mêmes vendeur et client que la facture annulée
    seller: JSON.parse(original.sellerJson) as Company,
    buyer: JSON.parse(original.buyerJson) as Buyer,
    adminId: input.adminId,
  });
}

/** Factures et avoirs d'un ou plusieurs comptes, du plus récent au plus ancien */
export async function invoiceSummaries(
  db: CloudDb,
  accountIds: string[],
): Promise<InvoiceSummary[]> {
  if (accountIds.length === 0) return [];
  const rows = await db
    .select()
    .from(invoice)
    .where(inArray(invoice.accountId, accountIds))
    .orderBy(desc(invoice.issuedAt), desc(invoice.seq));
  return rows.map((r) => summaryOf(r, rows));
}

export function summaryOf(
  r: typeof invoice.$inferSelect,
  all: (typeof invoice.$inferSelect)[],
): InvoiceSummary {
  const buyer = JSON.parse(r.buyerJson) as Buyer;
  return {
    id: r.id,
    number: r.number,
    kind: r.kind === 'credit' ? 'credit' : 'invoice',
    issuedAt: r.issuedAt.toISOString(),
    establishmentId: r.establishmentId,
    establishmentName: buyer.establishmentName,
    couponId: r.couponId,
    creditOf: r.creditOf,
    creditedBy: all.find((x) => x.creditOf === r.id)?.number ?? null,
    currency: 'USD',
    discountCents: r.discountCents,
    htCents: r.htCents,
    vatCents: r.vatCents,
    ttcCents: r.ttcCents,
    paymentRef: r.paymentRef,
  };
}

/** Montant en dollars pour l'impression : 1 234,50 $ (cents entiers, sans flottant) */
export function usd(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const units = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  return `${sign}${units},${String(abs % 100).padStart(2, '0')}\u00a0$`;
}

const frDate = (d: Date) =>
  d.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** Facture ou avoir en PDF (A4) */
export function invoicePdf(
  r: typeof invoice.$inferSelect,
  original?: typeof invoice.$inferSelect | null,
): Promise<Buffer> {
  const seller = JSON.parse(r.sellerJson) as Company;
  const buyer = JSON.parse(r.buyerJson) as Buyer;
  const lines = JSON.parse(r.linesJson) as InvoiceLine[];
  const credit = r.kind === 'credit';
  const pdf = new PDFDocument({ size: 'A4', margin: 50, info: { Title: r.number } });
  const chunks: Buffer[] = [];
  pdf.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) =>
    pdf.on('end', () => resolve(Buffer.concat(chunks))),
  );

  const left = 50;
  const right = 545;
  pdf.font('Helvetica-Bold').fontSize(18).text(seller.name, left, 50);
  pdf.font('Helvetica').fontSize(9).fillColor('#444');
  for (const l of [
    seller.address,
    [seller.phone, seller.email].filter(Boolean).join(' · '),
    `RCCM : ${seller.rccm} · Id. Nat. : ${seller.idNat} · NIF : ${seller.nif}`,
  ]) {
    if (l) pdf.text(l);
  }
  pdf.fillColor('#000');

  pdf
    .font('Helvetica-Bold')
    .fontSize(16)
    .text(credit ? `AVOIR ${r.number}` : `FACTURE ${r.number}`, left, 140);
  pdf
    .font('Helvetica')
    .fontSize(10)
    .text(`Date : ${frDate(r.issuedAt)}`);
  if (credit && original)
    pdf.text(`Annule la facture ${original.number} du ${frDate(original.issuedAt)}`);

  pdf.font('Helvetica-Bold').fontSize(10).text('Client', 330, 140);
  pdf.font('Helvetica');
  for (const l of buyerLines(buyer)) pdf.text(l, 330, undefined, { width: right - 330 });

  // Lignes
  // Lot C : le bloc « Client » peut être long ; les lignes commencent dessous
  let y = Math.max(240, pdf.y + 16);
  const cols = [left, 330, 390, 470];
  pdf.font('Helvetica-Bold').fontSize(9);
  pdf.text('Désignation', cols[0], y);
  pdf.text('Mois', cols[1], y, { width: 50, align: 'right' });
  pdf.text('Prix mensuel HT', cols[2], y, { width: 75, align: 'right' });
  pdf.text('Total HT', cols[3], y, { width: right - (cols[3] as number), align: 'right' });
  y += 16;
  pdf.moveTo(left, y).lineTo(right, y).strokeColor('#999').stroke();
  y += 6;
  pdf.font('Helvetica').fontSize(9);
  for (const l of lines) {
    pdf.text(l.label, cols[0], y, { width: 270 });
    pdf.text(String(l.months), cols[1], y, { width: 50, align: 'right' });
    pdf.text(l.yearly ? `${usd(l.monthlyHtCents)} / an` : usd(l.monthlyHtCents), cols[2], y, {
      width: 75,
      align: 'right',
    });
    pdf.text(usd(l.totalHtCents), cols[3], y, {
      width: right - (cols[3] as number),
      align: 'right',
    });
    y = pdf.y + 6;
  }
  pdf.moveTo(left, y).lineTo(right, y).stroke();
  y += 10;

  const total = (label: string, value: string, bold = false) => {
    pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 10);
    pdf.text(label, 330, y, { width: 130 });
    pdf.text(value, 460, y, { width: right - 460, align: 'right' });
    y += bold ? 18 : 15;
  };
  if (r.discountCents !== 0) {
    total('Total HT avant remise', usd(r.grossHtCents));
    total('Remise', usd(-r.discountCents));
  }
  total('Total HT', usd(r.htCents));
  total(`TVA ${r.vatRateBp / 100} %`, usd(r.vatCents));
  total(credit ? 'Total TTC à rembourser' : 'Total TTC', usd(r.ttcCents), true);

  y += 10;
  pdf.font('Helvetica').fontSize(10);
  if (credit) {
    if (r.discountReason) pdf.text(`Motif : ${r.discountReason}`, left, y);
  } else {
    pdf.text(
      r.paymentRef ? `Payée par Mobile Money, réf. ${r.paymentRef}.` : 'Payée par Mobile Money.',
      left,
      y,
    );
    if (r.discountReason) pdf.text(`Remise : ${r.discountReason}`, left);
  }
  pdf
    .fontSize(8)
    .fillColor('#666')
    .text('Montants en dollars américains (USD).', left, 770, {
      width: right - left,
      align: 'center',
    });
  pdf.end();
  return done;
}

/** F17.12 règles 2 à 4 + tarif annuel — totaux d'un abonnement ; 409 PRICE_MISSING si un module n'a pas de prix */
export async function quoteFor(
  db: CloudDb,
  input: {
    modules: LicensedModule[];
    months: number;
    discountCents?: number | undefined;
  },
): Promise<AdminQuoteResponse> {
  const prices = await listPrices(db);
  // Tarif annuel propre pour 12 mois (Nygma, 2026-12-12)
  const period = periodPrice(prices, input.modules, input.months);
  if (!period) throw new CloudAppError(409, 'PRICE_MISSING');
  const discount = input.discountCents ?? 0;
  if (discount > period.grossHtCents) throw new CloudAppError(400, 'DISCOUNT_TOO_HIGH');
  const totals = invoiceTotals({
    monthlyHtCents: period.unitHtCents,
    months: input.months,
    discountCents: discount,
    grossHtCents: period.grossHtCents,
  });
  return {
    monthlyHtCents: period.unitHtCents,
    source: period.source,
    yearly: period.yearly,
    ...totals,
    vatRateBp: VAT_RATE_BP,
  };
}
