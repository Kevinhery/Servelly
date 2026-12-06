import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  openDatabase,
  seedDemo,
  station,
  verifyAuditChain,
  verifyZChain,
  type DatabaseHandle,
} from '@restokasa/db';
import type {
  CashReport,
  CashSessionView,
  CashStatus,
  CatalogResponse,
  Checkout,
  LoginResponse,
  LoginUser,
  TicketDetail,
  ZReportView,
} from '@restokasa/shared';
import { buildServer } from './app';
import type { DayOpenGate } from './cash';

let h: DatabaseHandle;
let app: FastifyInstance;
let clock: Date;
let catalog: CatalogResponse;
let users: LoginUser[];
let out: string;
const tokens: Record<string, string> = {};

async function start(dayOpenGate?: DayOpenGate) {
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock,
    printQueueIntervalMs: false,
    ...(dayOpenGate ? { dayOpenGate } : {}),
  });
  await app.ready();
  users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  for (const [name, pin] of [
    ['Gérant', '1111'],
    ['Caissier', '2222'],
    ['Serveur', '3333'],
  ] as const) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === name)?.id, pin },
    });
    tokens[name] = (res.json() as LoginResponse).token;
  }
  catalog = (await app.inject({ url: '/api/catalog', headers: as() })).json() as CatalogResponse;
}

beforeEach(async () => {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  // « Terminé quand » d'E5 : le Z s'imprime dans un fichier (imprimante `file:`)
  out = join(tmpdir(), `servelly-cash-${Date.now()}-${Math.random().toString(36).slice(2)}.bin`);
  h.db
    .update(station)
    .set({ receiptPrinter: `file:${out}` })
    .run();
  clock = new Date(2026, 11, 7, 9, 0);
});

afterEach(async () => {
  await app.close();
  h.close();
  if (existsSync(out)) rmSync(out);
});

const as = (name = 'Caissier') => ({ authorization: `Bearer ${tokens[name]}` });
const productId = (name: string) => catalog.products.find((p) => p.name === name)?.id as string;
const post = (url: string, payload: object, headers: Record<string, string> = as()) =>
  app.inject({ method: 'POST', url, headers, payload });
const get = (url: string, headers: Record<string, string> = as()) => app.inject({ url, headers });
const actions = () =>
  h.db
    .select()
    .from(auditLog)
    .all()
    .map((a) => a.action);
const printedText = async () => {
  await app.print.processQueue();
  return existsSync(out) ? readFileSync(out, 'latin1') : '';
};

async function counterTicket(items: Array<[string, number]>, who = 'Caissier') {
  const t = (await post('/api/tickets', { type: 'counter' }, as(who))).json() as TicketDetail;
  await post(
    `/api/tickets/${t.id}/items`,
    { items: items.map(([name, quantity]) => ({ productId: productId(name), quantity })) },
    as(who),
  );
  return t;
}

const checkout = async (id: string) =>
  (await get(`/api/tickets/${id}/checkout`)).json() as Checkout;

async function openTill(who: string, floatCdf: number, floatUsd: number) {
  return post('/api/cash/sessions', { floatCdf, floatUsd }, as(who));
}

const noCount = { CDF: [], USD: [] };

describe('F11.1 ouverture de caisse et de la journée', () => {
  beforeEach(() => start());

  it('pas d’encaissement sans caisse ouverte ; fonds CDF et USD séparés', async () => {
    const t = await counterTicket([['Primus 72 cl', 1]]);
    const due = (await checkout(t.id)).remaining.CDF;
    const refused = await post(`/api/tickets/${t.id}/payments`, {
      method: 'cash',
      currency: 'CDF',
      amount: due,
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: { code: 'CASH_SESSION_REQUIRED' } });

    const opened = await openTill('Caissier', 50_000, 2_000);
    expect(opened.statusCode).toBe(201);
    const s = opened.json() as CashStatus;
    expect(s.day?.number).toBe(1);
    expect(s.session?.cash.float).toEqual({ CDF: 50_000, USD: 2_000 });
    expect(s.session?.cash.expected).toEqual({ CDF: 50_000, USD: 2_000 });
    expect(s.denominations.USD).toContain(2_000);

    // Une seule caisse ouverte par caissier ; la journée est partagée
    expect((await openTill('Caissier', 0, 0)).json()).toMatchObject({
      error: { code: 'CASH_ALREADY_OPEN' },
    });
    expect(((await openTill('Gérant', 0, 0)).json() as CashStatus).day?.number).toBe(1);
    expect(actions().filter((a) => a === 'day.open')).toHaveLength(1);
    expect(actions().filter((a) => a === 'cash.open')).toHaveLength(2);

    // Un serveur n'ouvre pas de caisse
    expect((await openTill('Serveur', 0, 0)).statusCode).toBe(403);
    // Montant non entier refusé (argent en entiers)
    expect(
      (await post('/api/cash/sessions', { floatCdf: 10.5, floatUsd: 0 }, as('Gérant'))).statusCode,
    ).toBe(400);
  });
});

describe('F18.4 point de contrôle à l’ouverture de la journée', () => {
  it('refusée tant que le point de contrôle ne la permet pas', async () => {
    await start(() => ({ ok: false, messageKey: 'errors.dayLocked' }));
    const res = await openTill('Caissier', 0, 0);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      error: { code: 'DAY_LOCKED', messageKey: 'errors.dayLocked' },
    });
  });
});

describe('F11.6 sorties de caisse et F3.8 tiroir', () => {
  beforeEach(() => start());

  it('droit dédié, motif et justificatif ; jamais plus que les espèces en caisse', async () => {
    await openTill('Caissier', 10_000, 0);
    const body = { currency: 'CDF', amount: 3_000, reason: 'Charbon', voucherRef: 'F-118' };
    // Le caissier n'a pas le droit : validation du gérant demandée
    expect((await post('/api/cash/outflows', body)).json()).toMatchObject({
      error: { code: 'PERMISSION_REQUIRED' },
    });
    const approval = await post('/api/auth/approve', {
      userId: users.find((u) => u.name === 'Gérant')?.id,
      pin: '1111',
      permission: 'cash.outflow',
    });
    const token = (approval.json() as { approvalToken: string }).approvalToken;
    const ok = await post('/api/cash/outflows', body, { ...as(), 'x-approval': token });
    expect(ok.statusCode).toBe(201);
    const s = ok.json() as CashStatus;
    expect(s.session?.cash.outflows).toEqual({ CDF: 3_000, USD: 0 });
    expect(s.session?.cash.expected).toEqual({ CDF: 7_000, USD: 0 });
    expect(s.session?.outflows[0]).toMatchObject({ reason: 'Charbon', voucherRef: 'F-118' });

    // Plus que les espèces attendues : refusé
    expect(
      (await post('/api/cash/outflows', { ...body, amount: 7_001 }, as('Gérant'))).json(),
    ).toMatchObject({ error: { code: 'CASH_SESSION_REQUIRED' } });
    await openTill('Gérant', 1_000, 0);
    expect(
      (await post('/api/cash/outflows', { ...body, amount: 1_001 }, as('Gérant'))).json(),
    ).toMatchObject({ error: { code: 'OUTFLOW_EXCEEDS_CASH' } });
    // Motif et justificatif obligatoires
    expect(
      (await post('/api/cash/outflows', { ...body, voucherRef: '' }, as('Gérant'))).statusCode,
    ).toBe(400);
    expect(actions()).toContain('cash.outflow');
    // Le tiroir s'est ouvert pour la sortie
    expect(await printedText()).toContain('\x1bp\x00');
  });

  it('ouverture manuelle du tiroir : droit et motif, tracée', async () => {
    expect((await post('/api/drawer/open', { reason: 'Monnaie' })).json()).toMatchObject({
      error: { code: 'PERMISSION_REQUIRED' },
    });
    expect((await post('/api/drawer/open', { reason: '' }, as('Gérant'))).statusCode).toBe(400);
    const ok = await post('/api/drawer/open', { reason: 'Faire la monnaie' }, as('Gérant'));
    expect(ok.statusCode).toBe(200);
    const entry = h.db
      .select()
      .from(auditLog)
      .all()
      .find((a) => a.action === 'drawer.open');
    expect(entry?.reason).toBe('Faire la monnaie');
    expect(await printedText()).toContain('\x1bp\x00');
  });
});

describe('E5 service complet : X, clôture par caissier, Z scellé', () => {
  beforeEach(() => start());

  it('un service de démonstration se termine par un Z correct imprimé dans un fichier', async () => {
    await openTill('Caissier', 50_000, 2_000);
    const rate = (await checkout((await counterTicket([['Primus 72 cl', 1]])).id)).rateScaled;
    expect(rate).not.toBeNull();

    // Vente 1 : espèces en dollars, rendu en francs
    const t1 = await counterTicket([['Primus 72 cl', 2]]);
    // Le ticket ouvert ci-dessus (contrôle du taux) est réglé en Mobile Money
    const open = (await get('/api/tickets')).json() as Array<{ id: string; number: string }>;
    const first = open.find((t) => t.id !== t1.id) as { id: string };
    const due1 = (await checkout(t1.id)).remaining;
    const pay1 = await post(`/api/tickets/${t1.id}/payments`, {
      method: 'cash',
      currency: 'USD',
      amount: 1_000,
      changeCurrency: 'CDF',
    });
    expect(pay1.statusCode).toBe(200);
    const change1 = (pay1.json() as Checkout).lastChange.CDF;
    expect(change1).toBeGreaterThan(0);
    const dueMm = (await checkout(first.id)).remaining.CDF;
    await post(`/api/tickets/${first.id}/payments`, {
      method: 'mobile_money',
      operator: 'mpesa',
      reference: 'MP-0001',
      currency: 'CDF',
      amount: dueMm,
    });

    // X : à tout moment, sans numéro, ne change rien
    const x1 = ((await get('/api/cash/day', as('Gérant'))).json() as { report: CashReport }).report;
    const x2 = ((await get('/api/cash/day', as('Gérant'))).json() as { report: CashReport }).report;
    expect(x1.kind).toBe('X');
    expect(x1.number).toBeNull();
    expect(x2.sales).toEqual(x1.sales);
    expect(x1.sales.tickets).toBe(2);
    expect(x1.cash.expected).toEqual({ CDF: 50_000 - change1, USD: 3_000 });
    expect(x1.byMethod.find((m) => m.method === 'mobile_money')?.amount).toEqual({
      CDF: dueMm,
      USD: 0,
    });
    expect(due1.USD).toBeGreaterThan(0);

    // Z bloqué tant qu'une addition est ouverte (règle 8)
    const left = await counterTicket([['Primus 72 cl', 1]]);
    const blocked = await post('/api/cash/day/close', {}, as('Gérant'));
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toMatchObject({ error: { code: 'OPEN_TICKETS' } });
    const dueLeft = (await checkout(left.id)).remaining.CDF;
    await post(`/api/tickets/${left.id}/payments`, {
      method: 'cash',
      currency: 'CDF',
      amount: dueLeft,
    });

    // … puis tant qu'une caisse est ouverte (règle 7)
    expect((await post('/api/cash/day/close', {}, as('Gérant'))).json()).toMatchObject({
      error: { code: 'CASH_SESSIONS_OPEN', details: { users: ['Caissier'] } },
    });

    // Clôture du caissier : 1 000 FC de moins en caisse, relevé M-Pesa juste
    const expected = { CDF: 50_000 - change1 + dueLeft, USD: 3_000 };
    const counts = {
      CDF: [
        { denomination: 20_000, quantity: Math.floor((expected.CDF - 1_000) / 20_000) },
        { denomination: 50, quantity: ((expected.CDF - 1_000) % 20_000) / 50 },
      ],
      USD: [{ denomination: 1_000, quantity: 3 }],
    };
    expect((expected.CDF - 1_000) % 50).toBe(0);
    // Coupure inconnue refusée
    expect(
      (
        await post('/api/cash/close', {
          counts: { CDF: [{ denomination: 3, quantity: 1 }], USD: [] },
        })
      ).statusCode,
    ).toBe(400);
    const closed = await post('/api/cash/close', {
      counts,
      declared: { mobile_money: { CDF: dueMm, USD: 0 } },
    });
    expect(closed.statusCode).toBe(200);
    const view = closed.json() as CashSessionView;
    expect(view.status).toBe('closed');
    expect(view.differences?.find((d) => d.method === 'cash')?.difference).toEqual({
      CDF: -1_000,
      USD: 0,
    });
    expect(view.differences?.find((d) => d.method === 'mobile_money')?.difference).toEqual({
      CDF: 0,
      USD: 0,
    });
    expect((await get('/api/cash/me')).json()).toMatchObject({ session: null });
    expect(await printedText()).toMatch(/CL.TURE DE CAISSE/);

    // Z : numéroté, haché, chaîné, imprimé
    const zRes = await post('/api/cash/day/close', {}, as('Gérant'));
    expect(zRes.statusCode).toBe(201);
    const z = zRes.json() as ZReportView;
    expect(z.number).toBe(1);
    expect(z.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(z.report.kind).toBe('Z');
    expect(z.report.sales.tickets).toBe(3);
    expect(z.report.sessions[0]?.differences?.[0]?.difference.CDF).toBe(-1_000);
    expect(z.report.openTickets).toEqual([]);
    const file = await printedText();
    expect(file).toMatch(/RAPPORT Z N. 000001/);
    expect(file).toContain(z.hash.slice(0, 32));

    // La journée est close : une nouvelle caisse ouvre la journée 2, puis Z n° 2 chaîné
    clock = new Date(2026, 11, 8, 9, 0);
    for (const [name, pin] of [['Gérant', '1111']] as const) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { userId: users.find((u) => u.name === name)?.id, pin },
      });
      tokens[name] = (res.json() as LoginResponse).token;
    }
    expect(((await openTill('Gérant', 0, 0)).json() as CashStatus).day?.number).toBe(2);
    await post('/api/cash/close', { counts: noCount }, as('Gérant'));
    const z2 = (await post('/api/cash/day/close', {}, as('Gérant'))).json() as ZReportView;
    expect(z2.number).toBe(2);
    expect(verifyZChain(h.db)).toEqual({ ok: true, checked: 2 });
    expect((await get('/api/cash/z/verify', as('Gérant'))).json()).toMatchObject({ ok: true });
    expect(
      ((await get('/api/cash/z', as('Gérant'))).json() as ZReportView[]).map((r) => r.number),
    ).toEqual([2, 1]);
    expect(verifyAuditChain(h.db).ok).toBe(true);

    // Duplicata d'un Z
    expect((await post(`/api/cash/z/${z.id}/print`, {}, as('Gérant'))).statusCode).toBe(200);
    expect(await printedText()).toContain('DUPLICATA');
  });

  it('F11.4 / NF2.2 : un Z ne peut être ni modifié ni supprimé ; une altération est détectée', async () => {
    await openTill('Gérant', 0, 0);
    await post('/api/cash/close', { counts: noCount }, as('Gérant'));
    const z = (await post('/api/cash/day/close', {}, as('Gérant'))).json() as ZReportView;
    expect(() =>
      h.sqlite.prepare('UPDATE z_report SET content_json = ? WHERE id = ?').run('{}', z.id),
    ).toThrow(/ajout seul/);
    expect(() => h.sqlite.prepare('DELETE FROM z_report WHERE id = ?').run(z.id)).toThrow(
      /ajout seul/,
    );
    expect(() => h.sqlite.prepare('UPDATE cash_close SET counted_cdf = 0').run()).toThrow(
      /ajout seul/,
    );
    // Même en contournant les déclencheurs, la vérification voit l'altération
    h.sqlite.exec('DROP TRIGGER z_report_no_update');
    h.sqlite.prepare('UPDATE z_report SET content_json = ? WHERE id = ?').run('{}', z.id);
    expect(verifyZChain(h.db)).toMatchObject({
      ok: false,
      brokenAt: { number: 1, reason: 'hash' },
    });
  });

  it('droits : le caissier ne fait ni X ni Z', async () => {
    await openTill('Caissier', 0, 0);
    expect((await get('/api/cash/day')).statusCode).toBe(403);
    expect((await post('/api/cash/day/close', {})).json()).toMatchObject({
      error: { code: 'PERMISSION_REQUIRED' },
    });
  });
});
