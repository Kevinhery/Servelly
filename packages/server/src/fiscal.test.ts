import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  establishment,
  fiscalInvoice,
  openDatabase,
  seedDemo,
  station,
  verifyAuditChain,
  type DatabaseHandle,
} from '@restokasa/db';
import type {
  CashReport,
  CatalogResponse,
  LoginResponse,
  LoginUser,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let catalog: CatalogResponse;
let users: LoginUser[];
const tokens: Record<string, string> = {};
const clock = new Date(2026, 11, 10, 12, 0);

async function start() {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  h.db.update(station).set({ receiptPrinter: 'file:/dev/null' }).run();
  h.db.update(establishment).set({ taxId: 'A1234567B' }).run();
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock,
    printTransport: () => ({ send: async () => {} }),
    printQueueIntervalMs: false,
  });
  await app.ready();
  users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  for (const [name, pin] of [
    ['Gérant', '1111'],
    ['Caissier', '2222'],
  ] as const) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === name)?.id, pin },
    });
    tokens[name] = (res.json() as LoginResponse).token;
    await app.inject({
      method: 'POST',
      url: '/api/cash/sessions',
      headers: as(name),
      payload: { floatCdf: 0, floatUsd: 0 },
    });
  }
  catalog = (await app.inject({ url: '/api/catalog', headers: as() })).json() as CatalogResponse;
}

afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name = 'Caissier') => ({ authorization: `Bearer ${tokens[name]}` });
const post = (url: string, payload: object, headers: Record<string, string> = as()) =>
  app.inject({ method: 'POST', url, headers, payload });
const productId = (name: string) => catalog.products.find((p) => p.name === name)?.id as string;

/** Addition comptoir : 2 Coca (2 × 2 500 FC) */
async function paidTicket() {
  const t = (await post('/api/tickets', { type: 'counter' })).json() as TicketDetail;
  await post(`/api/tickets/${t.id}/items`, {
    items: [{ productId: productId('Coca-Cola 33 cl'), quantity: 2 }],
  });
  const res = await post(`/api/tickets/${t.id}/payments`, {
    method: 'cash',
    currency: 'CDF',
    amount: 5_000,
  });
  expect(res.statusCode).toBeLessThan(300);
  return t;
}

/** Dernier ticket imprimé (aperçu texte de la file) */
const lastPrint = () =>
  (
    h.sqlite
      .prepare('SELECT preview FROM print_job ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get() as { preview: string } | undefined
  )?.preview ?? '';

describe('E13 (F15.1) numéro de facture continu et mentions', () => {
  beforeEach(() => start());

  it("donne FP1-000001, FP1-000002… à l'encaissement, sans trou malgré une fusion", async () => {
    const a = (await post('/api/tickets', { type: 'counter' })).json() as TicketDetail;
    const b = (await post('/api/tickets', { type: 'counter' })).json() as TicketDetail;
    await post(`/api/tickets/${b.id}/items`, {
      items: [{ productId: productId('Coca-Cola 33 cl'), quantity: 2 }],
    });
    // Le ticket B disparaît dans A : son numéro de commande est perdu, pas la facture
    await post(`/api/tickets/${a.id}/merge`, { sourceTicketId: b.id });
    await post(`/api/tickets/${a.id}/payments`, { method: 'cash', currency: 'CDF', amount: 5_000 });
    await paidTicket();
    const numbers = h.db
      .select()
      .from(fiscalInvoice)
      .all()
      .map((i) => i.number);
    expect(numbers).toEqual(['FP1-000001', 'FP1-000002']);
  });

  it('la facture imprimée porte NIF, n° de facture, commande, et TVA, sans mention de DEF', async () => {
    const t = await paidTicket();
    const res = await post(`/api/tickets/${t.id}/print`, { kind: 'receipt' });
    expect(res.statusCode).toBe(200);
    const text = lastPrint();
    expect(text).toContain('NIF A1234567B');
    expect(text).toContain('FACTURE FP1-000001');
    expect(text).toContain(`Commande ${t.number}`);
    expect(text).toMatch(/Total HT CDF\s+3 448 FC/);
    expect(text).toMatch(/TVA 16 % CDF\s+552 FC/);
    expect(text).not.toContain('NORMALISATION');
    expect(text).not.toContain('DEF');
  });

  it('le rapport du jour donne la plage des factures', async () => {
    await paidTicket();
    await paidTicket();
    const x = (await app.inject({ url: '/api/cash/day', headers: as('Gérant') })).json() as {
      report: CashReport;
    };
    const report = 'report' in x ? x.report : (x as unknown as CashReport);
    expect(report.invoiceRanges).toEqual([{ from: 'FP1-000001', to: 'FP1-000002', count: 2 }]);
  });
});

describe('E13 (F15.1) avoirs et intégrité', () => {
  beforeEach(() => start());

  it("un avoir est numéroté, rappelle la facture d'origine et porte la TVA", async () => {
    const t = await paidTicket();
    const note = (
      await post(
        `/api/tickets/${t.id}/credit-notes`,
        { reason: 'Erreur de saisie', refundMethod: 'cash' },
        as('Gérant'),
      )
    ).json() as { creditNote?: { id: string }; id?: string };
    const noteId =
      note.creditNote?.id ??
      (h.sqlite.prepare('SELECT id FROM credit_note LIMIT 1').get() as { id: string }).id;
    const res = await post(`/api/credit-notes/${noteId}/print`, {});
    expect(res.statusCode).toBe(200);
    const text = lastPrint();
    expect(text).toContain('AVOIR AV-P1-000001');
    expect(text).toContain('Sur facture FP1-000001');
    expect(text).toMatch(/TVA 16 % CDF\s+-552 FC/);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('une facture numérotée ne se modifie jamais', async () => {
    await paidTicket();
    expect(() => h.sqlite.prepare("UPDATE fiscal_invoice SET number = 'X'").run()).toThrow(
      /ajout seul/,
    );
    expect(() => h.sqlite.prepare('DELETE FROM fiscal_invoice').run()).toThrow(/ajout seul/);
  });
});
