import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  establishment,
  fiscalInvoice,
  fiscalReceipt,
  openDatabase,
  seedDemo,
  station,
  verifyAuditChain,
  type DatabaseHandle,
} from '@restokasa/db';
import { MockFiscalDevice } from '@restokasa/fiscal';
import type {
  CashReport,
  CatalogResponse,
  FiscalStatusView,
  LoginResponse,
  LoginUser,
  TicketDetail,
} from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let device: MockFiscalDevice;
let catalog: CatalogResponse;
let users: LoginUser[];
const tokens: Record<string, string> = {};
const clock = new Date(2026, 11, 10, 12, 0);

async function start(withDevice: boolean) {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  h.db.update(station).set({ receiptPrinter: 'file:/dev/null' }).run();
  h.db.update(establishment).set({ taxId: 'A1234567B' }).run();
  device = new MockFiscalDevice({ now: () => clock });
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock,
    printTransport: () => ({ send: async () => {} }),
    printQueueIntervalMs: false,
    fiscal: { device: withDevice ? device : null, intervalMs: false },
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
  beforeEach(() => start(false));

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

  it('la facture imprimée porte NIF, n° de facture, commande, TVA et « en attente »', async () => {
    const t = await paidTicket();
    const res = await post(`/api/tickets/${t.id}/print`, { kind: 'receipt' });
    expect(res.statusCode).toBe(200);
    const text = lastPrint();
    expect(text).toContain('NIF A1234567B');
    expect(text).toContain('FACTURE FP1-000001');
    expect(text).toContain(`Commande ${t.number}`);
    expect(text).toMatch(/Total HT CDF\s+3 448 FC/);
    expect(text).toMatch(/TVA 16 % CDF\s+552 FC/);
    expect(text).toContain('NORMALISATION EN ATTENTE');
  });

  it('le rapport du jour donne la plage des factures et les documents en attente', async () => {
    await paidTicket();
    await paidTicket();
    const x = (await app.inject({ url: '/api/cash/day', headers: as('Gérant') })).json() as {
      report: CashReport;
    };
    const report = 'report' in x ? x.report : (x as unknown as CashReport);
    expect(report.invoiceRanges).toEqual([{ from: 'FP1-000001', to: 'FP1-000002', count: 2 }]);
    expect(report.fiscalPending).toBe(2);
  });

  it('réglage : le gérant choisit le simulateur, pas le caissier', async () => {
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/fiscal/device',
          headers: as(),
          payload: { device: 'simulation' },
        })
      ).statusCode,
    ).toBe(403);
    const res = await app.inject({
      method: 'PUT',
      url: '/api/fiscal/device',
      headers: as('Gérant'),
      payload: { device: 'simulation' },
    });
    expect(res.json()).toMatchObject({ device: 'simulation', principal: true, hasTaxId: true });
  });
});

describe('E13 (F15.2, F15.3) normalisation par le DEF', () => {
  beforeEach(() => start(true));

  it('à l’impression, le DEF répond : code, compteurs et mention « simulation »', async () => {
    const t = await paidTicket();
    await post(`/api/tickets/${t.id}/print`, { kind: 'receipt' });
    const text = lastPrint();
    expect(text).toContain('SIMULATION - NON VALABLE');
    expect(text).toMatch(/Code DEF : SIM-/);
    expect(text).not.toContain('EN ATTENTE');
    expect(h.db.select().from(fiscalReceipt).all()).toHaveLength(1);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('DEF injoignable : la vente et l’impression continuent ; tout part dans l’ordre au retour', async () => {
    device.offline = true;
    const t1 = await paidTicket();
    await post(`/api/tickets/${t1.id}/print`, { kind: 'receipt' });
    expect(lastPrint()).toContain('NORMALISATION EN ATTENTE');
    await paidTicket();
    let status = (
      await app.inject({ url: '/api/fiscal/status', headers: as('Gérant') })
    ).json() as FiscalStatusView;
    expect(status.pending).toBe(2);
    expect(status.lastError).toBeTruthy();

    device.offline = false;
    // Délai d'attente après un échec : on force la relance comme le ferait le bouton
    h.sqlite.prepare('UPDATE fiscal_queue SET next_attempt_at = NULL').run();
    status = (await post('/api/fiscal/retry', {}, as('Gérant'))).json() as FiscalStatusView;
    expect(status.pending).toBe(0);
    const receipts = h.db.select().from(fiscalReceipt).all();
    const invoices = h.db.select().from(fiscalInvoice).all();
    const order = receipts.map((r) => invoices.find((i) => i.id === r.docId)?.number);
    expect(order).toEqual(['FP1-000001', 'FP1-000002']);

    // Le duplicata porte maintenant le code du DEF
    await post(`/api/tickets/${t1.id}/print`, { kind: 'receipt' });
    expect(lastPrint()).toContain('DUPLICATA');
    expect(lastPrint()).toMatch(/Code DEF : SIM-/);
  });

  it("un avoir est numéroté, rappelle la facture d'origine et passe par le DEF", async () => {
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
    expect(
      h.db
        .select()
        .from(fiscalReceipt)
        .all()
        .filter((r) => r.docType === 'credit_note'),
    ).toHaveLength(1);
  });

  it('une facture et ses éléments du DEF ne se modifient jamais', async () => {
    await paidTicket();
    expect(() => h.sqlite.prepare("UPDATE fiscal_invoice SET number = 'X'").run()).toThrow(
      /ajout seul/,
    );
    expect(() => h.sqlite.prepare('DELETE FROM fiscal_invoice').run()).toThrow(/ajout seul/);
  });
});
