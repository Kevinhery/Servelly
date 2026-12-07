/**
 * E10 (règle 8) — export des rapports en PDF (A4) et Excel, générés sur place.
 *
 * Un rapport est décrit comme un document neutre (sections de tableaux) puis
 * rendu dans l'un ou l'autre format. Dans Excel, les montants sont de vrais
 * nombres (USD en dollars avec 2 décimales, CDF en francs) et la devise est
 * dans sa propre colonne. Textes en français (langue de l'établissement en v1,
 * comme les tickets imprimés).
 */
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { formatMoney } from '@restokasa/shared';

export type Currency = 'CDF' | 'USD';
export interface MoneyCell {
  amount: number;
  currency: Currency;
}
export type Cell = string | number | MoneyCell | null;

export interface ExportColumn {
  label: string;
  kind: 'text' | 'int' | 'money';
  /** Largeur relative (1 par défaut, 2.5 pour un nom) */
  width?: number;
}

export interface ExportSection {
  title: string;
  columns: ExportColumn[];
  rows: Cell[][];
}

export interface ExportDocument {
  title: string;
  /** Ligne sous le titre : établissement, période, filtres */
  subtitle: string;
  sections: ExportSection[];
}

const isMoney = (c: Cell): c is MoneyCell => typeof c === 'object' && c !== null;

const textOf = (c: Cell): string => {
  if (c === null) return '';
  if (isMoney(c)) return formatMoney(c.amount, c.currency, 'fr');
  if (typeof c === 'number') return c.toLocaleString('fr-FR');
  return c;
};

// ——— Excel ———

export async function toXlsx(doc: ExportDocument): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Servelly';
  const used = new Set<string>();
  for (const section of doc.sections) {
    // Nom d'onglet : 31 caractères au plus, sans caractères interdits, unique
    let name = section.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28) || 'Feuille';
    for (let i = 2; used.has(name); i++) name = `${name.slice(0, 26)} ${i}`;
    used.add(name);
    const ws = wb.addWorksheet(name);
    ws.addRow([doc.title]).font = { bold: true, size: 14 };
    ws.addRow([doc.subtitle]);
    ws.addRow([]);
    // Une colonne « Devise » suit chaque groupe de montants d'une même ligne
    const header = ws.addRow(section.columns.map((c) => c.label));
    header.font = { bold: true };
    section.columns.forEach((c, i) => {
      ws.getColumn(i + 1).width = Math.max(10, Math.round((c.width ?? 1) * 14));
    });
    const moneyCols = section.columns.flatMap((c, i) => (c.kind === 'money' ? [i] : []));
    const currencyCol = section.columns.length + 1;
    if (moneyCols.length > 0) {
      header.getCell(currencyCol).value = 'Devise';
      ws.getColumn(currencyCol).width = 8;
    }
    for (const r of section.rows) {
      const row = ws.addRow(
        r.map((c) => {
          if (isMoney(c)) return c.currency === 'USD' ? c.amount / 100 : c.amount;
          return c;
        }),
      );
      const currencies = new Set(r.filter(isMoney).map((c) => c.currency));
      r.forEach((c, i) => {
        if (isMoney(c)) row.getCell(i + 1).numFmt = c.currency === 'USD' ? '#,##0.00' : '#,##0';
      });
      if (moneyCols.length > 0) {
        row.getCell(currencyCol).value = currencies.size === 1 ? [...currencies][0] : [...currencies].join('/');
      }
    }
  }
  if (doc.sections.length === 0) wb.addWorksheet(doc.title.slice(0, 28)).addRow([doc.title]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ——— PDF ———

export function toPdf(doc: ExportDocument): Promise<Buffer> {
  const wide = doc.sections.some((s) => s.columns.length > 7);
  const pdf = new PDFDocument({
    size: 'A4',
    layout: wide ? 'landscape' : 'portrait',
    margin: 36,
    info: { Title: doc.title, Producer: 'Servelly', Creator: 'Servelly' },
  });
  const chunks: Buffer[] = [];
  pdf.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => pdf.on('end', () => resolve(Buffer.concat(chunks))));

  const left = pdf.page.margins.left;
  const usable = pdf.page.width - left - pdf.page.margins.right;
  const bottom = () => pdf.page.height - pdf.page.margins.bottom - 14;

  pdf.font('Helvetica-Bold').fontSize(15).text(doc.title, left);
  pdf.font('Helvetica').fontSize(9).fillColor('#555').text(doc.subtitle).fillColor('#000');
  pdf.moveDown(0.8);

  for (const section of doc.sections) {
    const total = section.columns.reduce((s, c) => s + (c.width ?? 1), 0);
    const widths = section.columns.map((c) => ((c.width ?? 1) / total) * usable);
    const drawRow = (cells: string[], bold: boolean, kinds: ExportColumn['kind'][]) => {
      pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      const heights = cells.map((t, i) => pdf.heightOfString(t, { width: (widths[i] ?? 0) - 4 }));
      const h = Math.max(10, ...heights) + 3;
      if (pdf.y + h > bottom()) {
        pdf.addPage();
        pdf.y = pdf.page.margins.top;
      }
      const y = pdf.y;
      let x = left;
      cells.forEach((t, i) => {
        const w = widths[i] ?? 0;
        pdf.text(t, x + 2, y + 1, { width: w - 4, align: kinds[i] === 'text' ? 'left' : 'right' });
        x += w;
      });
      pdf
        .moveTo(left, y + h)
        .lineTo(left + usable, y + h)
        .lineWidth(bold ? 0.8 : 0.3)
        .strokeColor(bold ? '#333' : '#ccc')
        .stroke();
      pdf.x = left;
      pdf.y = y + h + 1;
    };
    if (pdf.y + 40 > bottom()) {
      pdf.addPage();
      pdf.y = pdf.page.margins.top;
    }
    pdf.font('Helvetica-Bold').fontSize(11).text(section.title, left, pdf.y);
    pdf.moveDown(0.3);
    const kinds = section.columns.map((c) => c.kind);
    drawRow(section.columns.map((c) => c.label), true, kinds);
    if (section.rows.length === 0) {
      pdf.font('Helvetica-Oblique').fontSize(8).text('Aucune donnée', left + 2, pdf.y + 2);
      pdf.x = left;
    }
    for (const r of section.rows) drawRow(r.map(textOf), false, kinds);
    pdf.moveDown(1);
  }
  pdf.end();
  return done;
}
