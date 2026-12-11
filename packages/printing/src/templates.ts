/**
 * Gabarits d'impression (F3.7, F4.2, F14.3). Ils ne calculent rien : les
 * montants arrivent déjà formatés (avec leur devise) depuis le serveur, qui
 * seul applique les règles d'argent.
 */
import { columns, COLUMNS, type Block, type PaperWidth, type PrintDocument } from './document';

/** F14.3 — personnalisation : nom, mentions (adresse, RCCM, NIF…), pied de page. */
export interface ReceiptBranding {
  name: string;
  headerLines: string[];
  footerLines: string[];
}

export interface DocLine {
  quantity: number;
  name: string;
  /** Montant de la ligne, formaté */
  amount: string;
  /** Options, menu, remise de ligne… */
  details?: string[];
}

export interface LabelValue {
  label: string;
  value: string;
  bold?: boolean;
}

export type ReceiptKind = 'receipt' | 'bill' | 'invoice' | 'credit_note';

/** E13 (F15.1) — bloc du dispositif électronique fiscal (DEF) */
export interface FiscalBlock {
  /** « SIMULATION - NON VALABLE » ou « NORMALISATION EN ATTENTE » */
  banner?: string;
  /** Code, appareil, compteurs, date de normalisation */
  lines: string[];
}

export interface ReceiptData {
  kind: ReceiptKind;
  number: string;
  date: string;
  /** « Table 4 · 3 couverts », « Comptoir », « Onglet : Papa Didier » */
  place: string;
  waiter: string;
  station: string;
  /** Facture nominative : client */
  customer?: { name: string; lines: string[] };
  /** E13 — référence de la commande (numéro du ticket en salle) */
  orderRef?: string;
  /** E13 — avoir : numéro de la facture d'origine */
  originalRef?: string;
  lines: DocLine[];
  totals: LabelValue[];
  /** E13 (F15.1) — HT, TVA par taux, par devise */
  taxes?: LabelValue[];
  /** Ticket payé : paiements et rendu */
  payments?: LabelValue[];
  /** Note libre (F2.5) */
  note?: string;
  /** E13 — taux du jour utilisé (« 1 $ = 2 800 FC ») */
  rate?: string;
  /** E13 — éléments du DEF ou « en attente » */
  fiscal?: FiscalBlock;
  /** QR code du DEF */
  qr?: string;
  reprint?: boolean;
}

/** Libellés imprimés ; le serveur fournit la langue de l'établissement. */
export interface ReceiptLabels {
  titles: Record<ReceiptKind, string>;
  waiter: string;
  station: string;
  customer: string;
  payments: string;
  reprint: string;
  billNotice: string;
  orderRef: string;
  originalRef: string;
  rate: string;
}

export const LABELS_FR: ReceiptLabels = {
  titles: { receipt: 'FACTURE', bill: 'NOTE', invoice: 'FACTURE', credit_note: 'AVOIR' },
  waiter: 'Servi par',
  station: 'Poste',
  customer: 'Client',
  payments: 'Paiements',
  reprint: 'DUPLICATA',
  billNotice: 'Note avant paiement - ne vaut pas reçu',
  orderRef: 'Commande',
  originalRef: 'Sur facture',
  rate: 'Taux',
};

export const LABELS_EN: ReceiptLabels = {
  titles: { receipt: 'INVOICE', bill: 'BILL', invoice: 'INVOICE', credit_note: 'CREDIT NOTE' },
  waiter: 'Served by',
  station: 'Station',
  customer: 'Customer',
  payments: 'Payments',
  reprint: 'COPY',
  billNotice: 'Bill before payment - not a receipt',
  orderRef: 'Order',
  originalRef: 'On invoice',
  rate: 'Rate',
};

const pre = (lines: string[], bold = false): Block[] =>
  lines.map((text) => ({ kind: 'pre', text, bold }) as Block);

/** Ticket client, note avant paiement ou facture nominative (F3.7). */
export function receiptDocument(
  data: ReceiptData,
  branding: ReceiptBranding,
  labels: ReceiptLabels,
  width: PaperWidth = 80,
): PrintDocument {
  const w = COLUMNS[width];
  const b: Block[] = [
    { kind: 'text', text: branding.name, align: 'center', bold: true, double: true },
    ...branding.headerLines.map((text) => ({ kind: 'text', text, align: 'center' }) as Block),
    { kind: 'feed' },
    {
      kind: 'text',
      text: `${labels.titles[data.kind]} ${data.number}`,
      align: 'center',
      bold: true,
    },
  ];
  if (data.reprint) b.push({ kind: 'text', text: labels.reprint, align: 'center', bold: true });
  b.push({ kind: 'text', text: data.date, align: 'center' });
  if (data.orderRef) {
    b.push({ kind: 'text', text: `${labels.orderRef} ${data.orderRef}`, align: 'center' });
  }
  if (data.originalRef) {
    b.push({ kind: 'text', text: `${labels.originalRef} ${data.originalRef}`, align: 'center' });
  }
  b.push(
    { kind: 'rule' },
    { kind: 'text', text: data.place },
    { kind: 'text', text: `${labels.waiter} : ${data.waiter} · ${labels.station} ${data.station}` },
  );
  if (data.customer) {
    b.push(
      { kind: 'rule' },
      { kind: 'text', text: `${labels.customer} : ${data.customer.name}`, bold: true },
      ...data.customer.lines.map((text) => ({ kind: 'text', text }) as Block),
    );
  }
  b.push({ kind: 'rule' });
  for (const l of data.lines) {
    b.push(...pre(columns(`${l.quantity} x ${l.name}`, l.amount, w)));
    for (const d of l.details ?? []) b.push({ kind: 'text', text: `   ${d}` });
  }
  b.push({ kind: 'rule' });
  for (const t of data.totals) b.push(...pre(columns(t.label, t.value, w), t.bold));
  if (data.taxes?.length) {
    b.push({ kind: 'rule' });
    for (const t of data.taxes) b.push(...pre(columns(t.label, t.value, w), t.bold));
  }
  if (data.payments?.length) {
    b.push({ kind: 'rule' }, { kind: 'text', text: labels.payments, bold: true });
    for (const p of data.payments) b.push(...pre(columns(p.label, p.value, w), p.bold));
  }
  if (data.rate) b.push({ kind: 'text', text: `${labels.rate} : ${data.rate}` });
  if (data.note) b.push({ kind: 'feed' }, { kind: 'text', text: data.note });
  if (data.kind === 'bill') {
    b.push({ kind: 'feed' }, { kind: 'text', text: labels.billNotice, align: 'center' });
  }
  if (data.fiscal) {
    b.push({ kind: 'rule' });
    if (data.fiscal.banner) {
      b.push({ kind: 'text', text: data.fiscal.banner, align: 'center', bold: true });
    }
    for (const text of data.fiscal.lines) b.push({ kind: 'text', text, align: 'center' });
  }
  if (data.qr) b.push({ kind: 'feed' }, { kind: 'qr', data: data.qr });
  if (branding.footerLines.length) {
    b.push(
      { kind: 'feed' },
      ...branding.footerLines.map((text) => ({ kind: 'text', text, align: 'center' }) as Block),
    );
  }
  b.push({ kind: 'cut' });
  return { width, blocks: b };
}

export interface KitchenTicketData {
  /** Poste de préparation : « Cuisine », « Bar »… */
  prepStation: string;
  number: string;
  place: string;
  waiter: string;
  time: string;
  lines: Array<{ quantity: number; name: string; notes?: string[] }>;
  note?: string;
  reprint?: boolean;
}

export interface KitchenLabels {
  reprint: string;
  note: string;
}

export const KITCHEN_LABELS_FR: KitchenLabels = { reprint: 'RAPPEL', note: 'Note' };
export const KITCHEN_LABELS_EN: KitchenLabels = { reprint: 'REMINDER', note: 'Note' };

/** Bon de préparation par poste (F4.2) : gros caractères, aucun prix. */
export function kitchenTicketDocument(
  data: KitchenTicketData,
  labels: KitchenLabels,
  width: PaperWidth = 80,
): PrintDocument {
  const b: Block[] = [
    {
      kind: 'text',
      text: data.prepStation.toUpperCase(),
      align: 'center',
      bold: true,
      double: true,
    },
  ];
  if (data.reprint) b.push({ kind: 'text', text: labels.reprint, align: 'center', bold: true });
  b.push(
    { kind: 'text', text: data.place, bold: true, double: true },
    { kind: 'text', text: `${data.number} · ${data.waiter} · ${data.time}` },
    { kind: 'rule', char: '=' },
  );
  for (const l of data.lines) {
    b.push({ kind: 'text', text: `${l.quantity} x ${l.name}`, bold: true, double: true });
    for (const n of l.notes ?? []) b.push({ kind: 'text', text: `  > ${n}` });
  }
  if (data.note) b.push({ kind: 'rule' }, { kind: 'text', text: `${labels.note} : ${data.note}` });
  b.push({ kind: 'cut' });
  return { width, blocks: b };
}

/** Rubrique d'un rapport : titre facultatif et lignes « libellé … valeur » */
export interface ReportSection {
  title?: string;
  rows: LabelValue[];
}

/** E5 — rapport de caisse (X, Z, clôture d'un caissier) déjà calculé et formaté */
export interface ReportData {
  /** « RAPPORT Z N° 000012 », « RAPPORT X », « CLÔTURE DE CAISSE » */
  title: string;
  /** Date, période, poste… une ligne chacune */
  subtitle: string[];
  sections: ReportSection[];
  /** Mentions finales (empreinte du Z, signature…) */
  footer?: string[];
  reprint?: string;
}

/** F11.4 — gabarit des rapports X et Z et de la clôture d'un caissier */
export function reportDocument(
  data: ReportData,
  branding: ReceiptBranding,
  width: PaperWidth = 80,
): PrintDocument {
  const w = COLUMNS[width];
  const b: Block[] = [
    { kind: 'text', text: branding.name, align: 'center', bold: true },
    { kind: 'feed' },
    { kind: 'text', text: data.title, align: 'center', bold: true, double: true },
  ];
  if (data.reprint) b.push({ kind: 'text', text: data.reprint, align: 'center', bold: true });
  for (const s of data.subtitle) b.push({ kind: 'text', text: s, align: 'center' });
  for (const section of data.sections) {
    b.push({ kind: 'rule' });
    if (section.title) b.push({ kind: 'text', text: section.title, bold: true });
    for (const r of section.rows) b.push(...pre(columns(r.label, r.value, w), r.bold));
  }
  if (data.footer?.length) {
    b.push({ kind: 'rule' }, ...data.footer.map((text) => ({ kind: 'text', text }) as Block));
  }
  b.push({ kind: 'cut' });
  return { width, blocks: b };
}

/** F3.8 — impulsion d'ouverture du tiroir-caisse, sans rien imprimer */
export function drawerDocument(width: PaperWidth = 80): PrintDocument {
  return { width, blocks: [{ kind: 'drawer' }] };
}
