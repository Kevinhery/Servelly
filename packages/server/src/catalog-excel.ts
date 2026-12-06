/**
 * F7.6 — import / export du catalogue en Excel (.xlsx).
 *
 * Feuilles :
 *   « Produits »  : Famille | Sous-famille | Produit | Prix TTC | Devise | TVA % |
 *                   Poste | Code-barres | Couleur | Disponible
 *   « Variantes » : Produit | Variante | Prix TTC
 *
 * Excel stocke les nombres en virgule flottante : les prix sont relus comme
 * texte à 2 décimales puis convertis en entiers (unité mineure). Aucun calcul
 * d'argent en flottant.
 */
import ExcelJS from 'exceljs';
import { parseMoneyInput, type CurrencyCode } from '@restokasa/shared';
import {
  listCatalog,
  prepStation,
  product,
  productFamily,
  productVariant,
  taxRate,
  type BusinessTx,
  type CatalogRows,
} from '@restokasa/db';

export const PRODUCT_SHEET = 'Produits';
export const VARIANT_SHEET = 'Variantes';
export const PRODUCT_HEADERS = [
  'Famille',
  'Sous-famille',
  'Produit',
  'Prix TTC',
  'Devise',
  'TVA %',
  'Poste',
  'Code-barres',
  'Couleur',
  'Disponible',
] as const;
export const VARIANT_HEADERS = ['Produit', 'Variante', 'Prix TTC'] as const;

export interface ImportedProduct {
  row: number;
  family: string;
  subFamily: string | null;
  name: string;
  price: number;
  currency: CurrencyCode;
  rateBp: number;
  prepStation: string | null;
  barcode: string | null;
  color: string | null;
  available: boolean;
}

export interface ImportedVariant {
  row: number;
  product: string;
  name: string;
  /** Texte du prix : converti avec la devise du produit au moment d'appliquer */
  priceText: string;
}

export interface ImportIssue {
  sheet: string;
  row: number;
  /** Colonne concernée (en-tête du fichier) */
  column: string;
  /** Clé i18n du problème */
  messageKey: string;
}

export interface ParsedImport {
  products: ImportedProduct[];
  variants: ImportedVariant[];
  issues: ImportIssue[];
}

function minorToSheet(amount: number, currency: CurrencyCode): number {
  // Affichage seulement : 550 cents → 5.5 dans la cellule (format 0.00)
  return currency === 'USD' ? amount / 100 : amount;
}

/** Catalogue → classeur Excel. */
export async function buildCatalogWorkbook(rows: CatalogRows): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Restokasa POS';
  const families = new Map(rows.families.map((f) => [f.id, f]));
  const taxes = new Map(rows.taxRates.map((t) => [t.id, t]));
  const posts = new Map(rows.prepStations.map((s) => [s.id, s]));
  const products = new Map(rows.products.map((p) => [p.id, p]));

  const sheet = wb.addWorksheet(PRODUCT_SHEET);
  sheet.addRow([...PRODUCT_HEADERS]).font = { bold: true };
  for (const p of rows.products) {
    const family = families.get(p.familyId);
    const parent = family?.parentId ? families.get(family.parentId) : undefined;
    const added = sheet.addRow([
      parent ? parent.name : (family?.name ?? ''),
      parent ? (family?.name ?? '') : '',
      p.name,
      minorToSheet(p.basePrice, p.currency),
      p.currency,
      (taxes.get(p.taxRateId)?.rateBp ?? 0) / 100,
      p.prepStationId ? (posts.get(p.prepStationId)?.name ?? '') : '',
      p.barcode ?? '',
      p.color ?? '',
      p.available ? 'oui' : 'non',
    ]);
    added.getCell(4).numFmt = p.currency === 'USD' ? '0.00' : '0';
    // Code-barres en texte : Excel ne doit pas le transformer en nombre
    added.getCell(8).numFmt = '@';
  }
  sheet.columns.forEach((col, i) => (col.width = i === 2 ? 30 : 16));

  const vsheet = wb.addWorksheet(VARIANT_SHEET);
  vsheet.addRow([...VARIANT_HEADERS]).font = { bold: true };
  for (const v of rows.variants) {
    const p = products.get(v.productId);
    if (!p) continue;
    const added = vsheet.addRow([p.name, v.name, minorToSheet(v.price, p.currency)]);
    added.getCell(3).numFmt = p.currency === 'USD' ? '0.00' : '0';
  }
  vsheet.columns.forEach((col, i) => (col.width = i === 0 ? 30 : 16));

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Valeur de cellule → texte (formules, liens et textes enrichis compris). */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    // 2 décimales au plus : 5.499999999 → « 5.50 », jamais de calcul flottant ensuite
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'boolean') return value ? 'oui' : 'non';
  if (value instanceof Date) return '';
  if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
  if ('text' in value) return String(value.text).trim();
  if ('richText' in value)
    return value.richText
      .map((r) => r.text)
      .join('')
      .trim();
  return '';
}

function headerIndex(sheet: ExcelJS.Worksheet, headers: readonly string[]): Map<string, number> {
  const map = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, col) => {
    const label = cellText(cell.value).toLowerCase();
    const known = headers.find((h) => h.toLowerCase() === label);
    if (known) map.set(known, col);
  });
  return map;
}

const YES = new Set(['oui', 'o', 'yes', 'y', '1', 'vrai', 'true', '']);

/** « 16 », « 16 % », « 16,5 » → points de base (1 600, 1 650) ; null si invalide */
function parseRate(text: string): number | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?\s*%?$/.exec(text);
  if (!match) return null;
  const bp = Number(match[1]) * 100 + Number((match[2] ?? '0').padEnd(2, '0'));
  return bp <= 10_000 ? bp : null;
}

/** Classeur Excel → lignes vérifiées + liste des problèmes (rien n'est écrit ici). */
export async function parseCatalogWorkbook(data: Buffer): Promise<ParsedImport> {
  const wb = new ExcelJS.Workbook();
  const result: ParsedImport = { products: [], variants: [], issues: [] };
  try {
    await wb.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    result.issues.push({ sheet: '', row: 0, column: '', messageKey: 'import.unreadable' });
    return result;
  }
  const sheet = wb.getWorksheet(PRODUCT_SHEET);
  if (!sheet) {
    result.issues.push({
      sheet: PRODUCT_SHEET,
      row: 0,
      column: '',
      messageKey: 'import.missingSheet',
    });
    return result;
  }
  const cols = headerIndex(sheet, PRODUCT_HEADERS);
  for (const required of ['Famille', 'Produit', 'Prix TTC', 'Devise'] as const) {
    if (!cols.has(required)) {
      result.issues.push({
        sheet: PRODUCT_SHEET,
        row: 1,
        column: required,
        messageKey: 'import.missingColumn',
      });
    }
  }
  if (result.issues.length > 0) return result;

  const seen = new Set<string>();
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const get = (h: (typeof PRODUCT_HEADERS)[number]) => {
      const col = cols.get(h);
      return col ? cellText(row.getCell(col).value) : '';
    };
    const name = get('Produit');
    if (!name && !get('Famille')) return; // ligne vide
    const issue = (column: string, messageKey: string) =>
      result.issues.push({ sheet: PRODUCT_SHEET, row: rowNumber, column, messageKey });

    const family = get('Famille');
    const currency = get('Devise').toUpperCase();
    const rateText = get('TVA %');
    const rateBp = rateText === '' ? 1600 : parseRate(rateText);
    const color = get('Couleur');
    const barcode = get('Code-barres');
    const before = result.issues.length;
    if (!name || name.length > 80) issue('Produit', 'import.invalidName');
    if (!family || family.length > 80) issue('Famille', 'import.invalidName');
    if (currency !== 'CDF' && currency !== 'USD') issue('Devise', 'import.invalidCurrency');
    const price =
      currency === 'CDF' || currency === 'USD' ? parseMoneyInput(get('Prix TTC'), currency) : null;
    if (price === null && (currency === 'CDF' || currency === 'USD')) {
      issue('Prix TTC', 'import.invalidPrice');
    }
    if (rateBp === null) issue('TVA %', 'import.invalidRate');
    if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) issue('Couleur', 'import.invalidColor');
    if (barcode && !/^[0-9A-Za-z-]{4,32}$/.test(barcode))
      issue('Code-barres', 'import.invalidBarcode');
    const key = name.toLowerCase();
    if (name && seen.has(key)) issue('Produit', 'import.duplicateName');
    seen.add(key);
    if (result.issues.length > before || price === null || rateBp === null) return;

    result.products.push({
      row: rowNumber,
      family,
      subFamily: get('Sous-famille') || null,
      name,
      price,
      currency: currency as CurrencyCode,
      rateBp,
      prepStation: get('Poste') || null,
      barcode: barcode || null,
      color: color || null,
      available: YES.has(get('Disponible').toLowerCase()),
    });
  });

  const vsheet = wb.getWorksheet(VARIANT_SHEET);
  if (vsheet) {
    const vcols = headerIndex(vsheet, VARIANT_HEADERS);
    vsheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const get = (h: (typeof VARIANT_HEADERS)[number]) => {
        const col = vcols.get(h);
        return col ? cellText(row.getCell(col).value) : '';
      };
      const product = get('Produit');
      const name = get('Variante');
      if (!product && !name) return;
      if (!product || !name || name.length > 80) {
        result.issues.push({
          sheet: VARIANT_SHEET,
          row: rowNumber,
          column: 'Variante',
          messageKey: 'import.invalidName',
        });
        return;
      }
      result.variants.push({ row: rowNumber, product, name, priceText: get('Prix TTC') });
    });
  }
  return result;
}

export interface ImportSummary {
  productsCreated: number;
  productsUpdated: number;
  productsUnchanged: number;
  variantsCreated: number;
  variantsUpdated: number;
  familiesCreated: number;
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? '').toLowerCase() === (b ?? '').toLowerCase();

/**
 * Applique un import vérifié dans la transaction en cours. Rien n'est
 * supprimé : un produit absent du fichier reste dans le catalogue.
 * Produit reconnu par son code-barres, sinon par son nom.
 * Variantes dont le prix est invalide : ajoutées à `issues`.
 */
export function applyCatalogImport(
  tx: BusinessTx,
  parsed: ParsedImport,
): { summary: ImportSummary; issues: ImportIssue[] } {
  const summary: ImportSummary = {
    productsCreated: 0,
    productsUpdated: 0,
    productsUnchanged: 0,
    variantsCreated: 0,
    variantsUpdated: 0,
    familiesCreated: 0,
  };
  const issues: ImportIssue[] = [];
  const rows = listCatalog(tx.db);

  const familyFor = (name: string, parentId: string | null): string => {
    const found = rows.families.find((f) => same(f.name, name) && f.parentId === parentId);
    if (found) return found.id;
    const created = tx.insert(productFamily, {
      name,
      parentId,
      color: '#c2410c',
      sortOrder: rows.families.length,
    });
    rows.families.push(created);
    summary.familiesCreated++;
    return created.id;
  };
  const taxFor = (rateBp: number): string => {
    const found = rows.taxRates.find((r) => r.rateBp === rateBp);
    if (found) return found.id;
    const created = tx.insert(taxRate, { label: `TVA ${rateBp / 100} %`, rateBp });
    rows.taxRates.push(created);
    return created.id;
  };
  const postFor = (name: string | null): string | null => {
    if (!name) return null;
    const found = rows.prepStations.find((s) => same(s.name, name));
    if (found) return found.id;
    const created = tx.insert(prepStation, { name, sortOrder: rows.prepStations.length });
    rows.prepStations.push(created);
    return created.id;
  };

  for (const item of parsed.products) {
    const top = familyFor(item.family, null);
    const values = {
      name: item.name,
      familyId: item.subFamily ? familyFor(item.subFamily, top) : top,
      basePrice: item.price,
      currency: item.currency,
      taxRateId: taxFor(item.rateBp),
      prepStationId: postFor(item.prepStation),
      barcode: item.barcode,
      color: item.color,
      available: item.available,
    };
    const existing =
      (item.barcode ? rows.products.find((p) => p.barcode === item.barcode) : undefined) ??
      rows.products.find((p) => same(p.name, item.name));
    if (!existing) {
      const created = tx.insert(product, { ...values, sortOrder: rows.products.length });
      rows.products.push(created);
      summary.productsCreated++;
      continue;
    }
    const changed = (Object.keys(values) as (keyof typeof values)[]).filter(
      (k) => existing[k] !== values[k],
    );
    if (changed.length === 0) {
      summary.productsUnchanged++;
      continue;
    }
    if (
      existing.currency !== values.currency &&
      rows.variants.some((v) => v.productId === existing.id)
    ) {
      // Les variantes ont leur prix dans l'ancienne devise : refus explicite
      issues.push({
        sheet: PRODUCT_SHEET,
        row: item.row,
        column: 'Devise',
        messageKey: 'import.currencyChangeWithVariants',
      });
      continue;
    }
    const updated = tx.update(product, existing.id, values);
    rows.products[rows.products.indexOf(existing)] = updated;
    summary.productsUpdated++;
    if (changed.includes('basePrice')) {
      // « Modification de prix » tracée produit par produit (CLAUDE.md §5)
      tx.audit({
        action: 'product.price_change',
        entity: 'product',
        entityId: existing.id,
        before: { basePrice: existing.basePrice, currency: existing.currency },
        after: { basePrice: values.basePrice, currency: values.currency, source: 'import' },
      });
    }
  }

  for (const v of parsed.variants) {
    const p = rows.products.find((x) => same(x.name, v.product));
    if (!p) {
      issues.push({
        sheet: VARIANT_SHEET,
        row: v.row,
        column: 'Produit',
        messageKey: 'import.unknownProduct',
      });
      continue;
    }
    const price = parseMoneyInput(v.priceText, p.currency);
    if (price === null) {
      issues.push({
        sheet: VARIANT_SHEET,
        row: v.row,
        column: 'Prix TTC',
        messageKey: 'import.invalidPrice',
      });
      continue;
    }
    const existing = rows.variants.find((x) => x.productId === p.id && same(x.name, v.name));
    if (!existing) {
      rows.variants.push(
        tx.insert(productVariant, { productId: p.id, name: v.name, price, sortOrder: 0 }),
      );
      summary.variantsCreated++;
    } else if (existing.price !== price) {
      tx.update(productVariant, existing.id, { price });
      tx.audit({
        action: 'product_variant.price_change',
        entity: 'product_variant',
        entityId: existing.id,
        before: { price: existing.price },
        after: { price, source: 'import' },
      });
      summary.variantsUpdated++;
    }
  }
  return { summary, issues };
}
