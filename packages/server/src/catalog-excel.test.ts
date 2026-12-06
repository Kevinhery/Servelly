import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, openDatabase, seedDemo, type DatabaseHandle } from '@restokasa/db';
import type { CatalogResponse, LoginResponse, LoginUser } from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let owner: string;

beforeEach(async () => {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({ db: h.db, stationId: 'P1', version: 'test', logger: false });
  await app.ready();
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users.find((u) => u.name === 'Gérant')?.id, pin: '1111' },
  });
  owner = (res.json() as LoginResponse).token;
});

afterEach(async () => {
  await app.close();
  h.close();
});

const headers = () => ({ authorization: `Bearer ${owner}` });

async function exportWorkbook(): Promise<ExcelJS.Workbook> {
  const res = await app.inject({ url: '/api/catalog/export', headers: headers() });
  expect(res.statusCode).toBe(200);
  expect(res.headers['content-type']).toContain('spreadsheetml');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.rawPayload as unknown as ArrayBuffer);
  return wb;
}

async function importWorkbook(wb: ExcelJS.Workbook, dryRun: boolean) {
  const file = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const res = await app.inject({
    method: 'POST',
    url: '/api/catalog/import',
    headers: headers(),
    payload: { file, dryRun },
  });
  expect(res.statusCode).toBe(200);
  return res.json() as {
    applied: boolean;
    summary: Record<string, number> | null;
    issues: { sheet: string; row: number; column: string; messageKey: string }[];
  };
}

async function catalog(): Promise<CatalogResponse> {
  return (await app.inject({ url: '/api/catalog', headers: headers() })).json() as CatalogResponse;
}

function rowOf(sheet: ExcelJS.Worksheet, name: string): ExcelJS.Row {
  let found: ExcelJS.Row | undefined;
  sheet.eachRow((row) => {
    if (row.getCell(3).value === name) found = row;
  });
  if (!found) throw new Error(`ligne ${name} introuvable`);
  return found;
}

describe('F7.6 import / export Excel du catalogue', () => {
  it('export puis réimport sans changement : rien ne bouge', async () => {
    const wb = await exportWorkbook();
    const products = wb.getWorksheet('Produits');
    expect(products?.getRow(1).getCell(3).value).toBe('Produit');
    expect(rowOf(products as ExcelJS.Worksheet, 'Whisky (verre)').getCell(4).value).toBe(5);
    const result = await importWorkbook(wb, false);
    expect(result.issues).toEqual([]);
    expect(result.summary).toMatchObject({
      productsCreated: 0,
      productsUpdated: 0,
      variantsCreated: 0,
    });
    expect(result.summary?.['productsUnchanged']).toBeGreaterThanOrEqual(18);
  });

  it('aperçu à blanc, puis import réel : création, prix modifié tracé, variante', async () => {
    const wb = await exportWorkbook();
    const sheet = wb.getWorksheet('Produits') as ExcelJS.Worksheet;
    rowOf(sheet, 'Primus 72 cl').getCell(4).value = 3200;
    // Prix USD saisi comme nombre décimal dans Excel : 5,50 $ → 550 cents
    sheet.addRow(['Boissons', 'Cocktails', 'Mojito', 5.5, 'USD', 16, 'Bar', '', '#be185d', 'oui']);
    wb.getWorksheet('Variantes')?.addRow(['Mojito', 'Pichet', 18.99]);

    const preview = await importWorkbook(wb, true);
    expect(preview).toMatchObject({
      applied: false,
      summary: { productsCreated: 1, productsUpdated: 1, variantsCreated: 1, familiesCreated: 1 },
    });
    expect((await catalog()).products.find((p) => p.name === 'Mojito')).toBeUndefined();

    const done = await importWorkbook(wb, false);
    expect(done.applied).toBe(true);
    const c = await catalog();
    const mojito = c.products.find((p) => p.name === 'Mojito');
    expect(mojito).toMatchObject({ basePrice: 550, currency: 'USD', color: '#be185d' });
    expect(c.variants.find((v) => v.productId === mojito?.id)).toMatchObject({
      name: 'Pichet',
      price: 1899,
    });
    expect(c.products.find((p) => p.name === 'Primus 72 cl')?.basePrice).toBe(3200);
    const actions = h.db
      .select()
      .from(auditLog)
      .all()
      .map((e) => e.action);
    expect(actions).toContain('product.price_change');
    expect(actions).toContain('catalog.import');
  });

  it('une ligne invalide : rien n’est enregistré et la ligne est signalée', async () => {
    const wb = await exportWorkbook();
    const sheet = wb.getWorksheet('Produits') as ExcelJS.Worksheet;
    sheet.addRow(['Boissons', '', 'Bissap', 'abc', 'CDF']);
    sheet.addRow(['Boissons', '', 'Kombucha', 2000, 'EUR']);
    sheet.addRow(['Boissons', '', 'Thé', 1500.5, 'CDF']);
    const result = await importWorkbook(wb, false);
    expect(result.applied).toBe(false);
    expect(result.issues.map((i) => [i.column, i.messageKey])).toEqual([
      ['Prix TTC', 'import.invalidPrice'],
      ['Devise', 'import.invalidCurrency'],
      ['Prix TTC', 'import.invalidPrice'],
    ]);
    expect(result.issues[0]?.row).toBe(sheet.rowCount - 2);
    expect((await catalog()).products.find((p) => p.name === 'Bissap')).toBeUndefined();
  });

  it('variante d’un produit inconnu : tout l’import est refusé', async () => {
    const wb = await exportWorkbook();
    (wb.getWorksheet('Produits') as ExcelJS.Worksheet).addRow([
      'Boissons',
      '',
      'Bissap',
      1500,
      'CDF',
    ]);
    wb.getWorksheet('Variantes')?.addRow(['Inconnu', 'Grand', 2000]);
    const result = await importWorkbook(wb, false);
    expect(result.applied).toBe(false);
    expect(result.issues).toMatchObject([
      { sheet: 'Variantes', messageKey: 'import.unknownProduct' },
    ]);
    expect((await catalog()).products.find((p) => p.name === 'Bissap')).toBeUndefined();
  });

  it('fichier illisible ou sans feuille Produits', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/api/catalog/import',
      headers: headers(),
      payload: { file: Buffer.from('pas un excel').toString('base64') },
    });
    expect(bad.json()).toMatchObject({
      applied: false,
      issues: [{ messageKey: 'import.unreadable' }],
    });
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Feuil1');
    expect((await importWorkbook(wb, true)).issues).toMatchObject([
      { messageKey: 'import.missingSheet' },
    ]);
  });

  it('droit catalog.manage exigé', async () => {
    const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === 'Serveur')?.id, pin: '3333' },
    });
    const waiter = (res.json() as LoginResponse).token;
    const exp = await app.inject({
      url: '/api/catalog/export',
      headers: { authorization: `Bearer ${waiter}` },
    });
    expect(exp.statusCode).toBe(403);
  });
});
