import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  openDatabase,
  seedDemo,
  syncOutbox,
  verifyAuditChain,
  type DatabaseHandle,
} from '@restokasa/db';
import type {
  CatalogResponse,
  FloorResponse,
  LoginResponse,
  LoginUser,
  TicketDetail,
  TicketSummary,
} from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let clock: Date;
let catalog: CatalogResponse;
let floor: FloorResponse;
const tokens: Record<string, string> = {};

beforeEach(async () => {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  // Lundi 7 décembre 2026, 12 h (heure locale) : hors happy hour
  clock = new Date(2026, 11, 7, 12, 0);
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock,
  });
  await app.ready();
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  for (const [name, pin] of [
    ['Gérant', '1111'],
    ['Serveur', '3333'],
  ] as const) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === name)?.id, pin },
    });
    tokens[name] = (res.json() as LoginResponse).token;
  }
  catalog = (
    await app.inject({ url: '/api/catalog', headers: as('Serveur') })
  ).json() as CatalogResponse;
  floor = (await app.inject({ url: '/api/floor', headers: as('Serveur') })).json() as FloorResponse;
});

afterEach(async () => {
  await app.close();
  h.close();
});

async function relogin() {
  const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users.find((u) => u.name === 'Serveur')?.id, pin: '3333' },
  });
  tokens['Serveur'] = (res.json() as LoginResponse).token;
}

const as = (name = 'Serveur') => ({ authorization: `Bearer ${tokens[name]}` });
const productId = (name: string) => catalog.products.find((p) => p.name === name)?.id as string;
const tableId = (name: string) => floor.tables.find((t) => t.name === name)?.id as string;

async function open(payload: object, who = 'Serveur') {
  return app.inject({ method: 'POST', url: '/api/tickets', headers: as(who), payload });
}
async function addItems(ticketId: string, items: object[]) {
  return app.inject({
    method: 'POST',
    url: `/api/tickets/${ticketId}/items`,
    headers: as(),
    payload: { items },
  });
}

describe('F2.3 / F2.4 / F2.13 ouverture', () => {
  it('ouvre une table avec couverts et serveur ; numéro continu par poste', async () => {
    const res = await open({ type: 'table', tableId: tableId('1'), covers: 4 });
    expect(res.statusCode).toBe(201);
    const t = res.json() as TicketDetail;
    expect(t).toMatchObject({
      number: 'P1-000001',
      type: 'table',
      covers: 4,
      waiterName: 'Serveur',
      status: 'open',
    });
    const counter = (await open({ type: 'counter' })).json() as TicketDetail;
    expect(counter.number).toBe('P1-000002');
    const tab = (await open({ type: 'tab', tabName: 'Papa Jules' })).json() as TicketDetail;
    expect(tab).toMatchObject({ number: 'P1-000003', tabName: 'Papa Jules' });
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('une table occupée ne s’ouvre pas deux fois', async () => {
    const first = (await open({ type: 'table', tableId: tableId('2') })).json() as TicketDetail;
    const again = await open({ type: 'table', tableId: tableId('2') });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({
      error: { code: 'TABLE_BUSY', details: { ticketId: first.id } },
    });
  });

  it('liste des additions ouvertes avec total par devise', async () => {
    const t = (await open({ type: 'table', tableId: tableId('3') })).json() as TicketDetail;
    await addItems(t.id, [
      { productId: productId('Simba 72 cl'), quantity: 2 },
      { productId: productId('Whisky (verre)') },
    ]);
    const list = (
      await app.inject({ url: '/api/tickets', headers: as() })
    ).json() as TicketSummary[];
    expect(list.find((x) => x.id === t.id)).toMatchObject({
      net: { CDF: 6000, USD: 500 },
      // 2 Simba + 1 Whisky
      pendingCount: 3,
    });
  });
});

describe('F16.6 note de l’addition', () => {
  it('ajoute, modifie puis retire la note ; tracé au journal', async () => {
    const t = (await open({ type: 'table', tableId: tableId('1') })).json() as TicketDetail;
    expect(t.note).toBeNull();
    const post = (note: string) =>
      app.inject({
        method: 'POST',
        url: `/api/tickets/${t.id}/note`,
        headers: as(),
        payload: { note },
      });
    expect(((await post('  Anniversaire, bougie  ')).json() as TicketDetail).note).toBe(
      'Anniversaire, bougie',
    );
    expect(((await post('')).json() as TicketDetail).note).toBeNull();
    expect((await post('x'.repeat(201))).statusCode).toBe(400);
    const notes = h.db
      .select()
      .from(auditLog)
      .all()
      .filter((e) => e.action === 'ticket.note');
    expect(notes).toHaveLength(2);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });
});

describe('F2.5 / F2.6 prise de commande, prix figés', () => {
  it('table + 3 articles + envoi', async () => {
    const t = (
      await open({ type: 'table', tableId: tableId('4'), covers: 2 })
    ).json() as TicketDetail;
    const res = await addItems(t.id, [
      { productId: productId('Primus 72 cl'), quantity: 2 },
      { productId: productId('Coca-Cola 33 cl') },
      { productId: productId('Frites'), comment: 'bien cuit' },
    ]);
    expect(res.statusCode).toBe(200);
    const d = res.json() as TicketDetail;
    expect(d.net).toEqual({ CDF: 2 * 3000 + 2000 + 4000, USD: 0 });
    expect(d.lines.find((l) => l.name === 'Frites')?.comment).toBe('bien cuit');
    const sent = (
      await app.inject({
        method: 'POST',
        url: `/api/tickets/${t.id}/send`,
        headers: as(),
        payload: {},
      })
    ).json() as TicketDetail;
    expect(sent.lines.every((l) => l.kitchenStatus === 'sent')).toBe(true);
    expect(sent.pendingCount).toBe(0);
    // Lignes et audit synchronisés
    expect(
      h.db
        .select()
        .from(syncOutbox)
        .all()
        .some((o) => o.tableName === 'order_line'),
    ).toBe(true);
    expect(
      h.db
        .select()
        .from(auditLog)
        .all()
        .map((e) => e.action),
    ).toEqual(expect.arrayContaining(['ticket.open', 'ticket.add_items', 'ticket.send']));
  });

  it('F7.4 : prix happy hour et VIP figés à l’ajout', async () => {
    const vip = (await open({ type: 'table', tableId: tableId('VIP 1') })).json() as TicketDetail;
    const salle = (await open({ type: 'table', tableId: tableId('5') })).json() as TicketDetail;
    const r1 = (
      await addItems(vip.id, [{ productId: productId('Primus 72 cl') }])
    ).json() as TicketDetail;
    expect(r1.lines[0]?.unitPrice).toBe(4000);
    // Happy hour (nouvelle connexion : la session précédente a expiré)
    clock = new Date(2026, 11, 7, 17, 0);
    await relogin();
    const r2 = (
      await addItems(salle.id, [{ productId: productId('Primus 72 cl') }])
    ).json() as TicketDetail;
    expect(r2.lines[0]?.unitPrice).toBe(2500);
    // Fin du happy hour : le prix déjà saisi ne bouge pas, le nouveau est au prix normal
    clock = new Date(2026, 11, 7, 19, 0);
    await relogin();
    const r3 = (
      await addItems(salle.id, [{ productId: productId('Primus 72 cl') }])
    ).json() as TicketDetail;
    expect(r3.lines.map((l) => l.unitPrice)).toEqual([2500, 3000]);
  });

  it('le même produit ajouté plusieurs fois augmente la quantité au lieu d’empiler des lignes', async () => {
    const t = (
      await open({ type: 'table', tableId: tableId('4'), covers: 2 })
    ).json() as TicketDetail;
    const primus = productId('Primus 72 cl');
    const chicken = productId('Poulet braisé');
    const frites = catalog.modifiers.find((m) => m.name === 'Frites')?.id;
    const mayo = catalog.modifiers.find((m) => m.name === 'Mayonnaise')?.id;
    await addItems(t.id, [{ productId: primus }]);
    await addItems(t.id, [{ productId: primus }]);
    await addItems(t.id, [{ productId: primus, quantity: 3 }]);
    await addItems(t.id, [{ productId: chicken, modifierIds: [frites] }]);
    await addItems(t.id, [{ productId: chicken, modifierIds: [frites] }]);
    // Choix différents, commentaire ou étape différents : lignes séparées
    await addItems(t.id, [{ productId: chicken, modifierIds: [frites, mayo] }]);
    await addItems(t.id, [{ productId: primus, comment: 'bien fraîche' }]);
    let d = (await addItems(t.id, [{ productId: primus, course: 2 }])).json() as TicketDetail;
    const rows = d.lines.map((l) => [l.name, l.quantity, l.comment, l.course]);
    expect(rows).toEqual([
      ['Primus 72 cl', 5, null, 1],
      ['Poulet braisé', 2, null, 1],
      ['Poulet braisé', 1, null, 1],
      ['Primus 72 cl', 1, 'bien fraîche', 1],
      ['Primus 72 cl', 1, null, 2],
    ]);
    expect(d.net.CDF).toBe(5 * 3000 + 2 * 15000 + 15000 + 500 + 3000 + 3000);
    // Une ligne envoyée ne bouge plus : le nouvel ajout fait une nouvelle ligne
    await app.inject({
      method: 'POST',
      url: `/api/tickets/${t.id}/send`,
      headers: as(),
      payload: {},
    });
    d = (await addItems(t.id, [{ productId: primus }])).json() as TicketDetail;
    expect(
      d.lines.filter((l) => l.name === 'Primus 72 cl').map((l) => [l.quantity, l.kitchenStatus]),
    ).toEqual([
      [5, 'sent'],
      [1, 'sent'],
      [1, 'sent'],
      [1, 'pending'],
    ]);
    // Une ligne déjà réduite (retrait avant envoi) n'est pas reprise
    const coca = productId('Coca-Cola 33 cl');
    d = (await addItems(t.id, [{ productId: coca, quantity: 2 }])).json() as TicketDetail;
    const cocaLine = d.lines.find((l) => l.name === 'Coca-Cola 33 cl');
    await app.inject({
      method: 'POST',
      url: `/api/tickets/${t.id}/void`,
      headers: as(),
      payload: { lineId: cocaLine?.id, quantity: 1 },
    });
    d = (await addItems(t.id, [{ productId: coca }])).json() as TicketDetail;
    expect(d.lines.filter((l) => l.name === 'Coca-Cola 33 cl').map((l) => l.quantity)).toEqual([
      1, 1,
    ]);
    expect(d.net.CDF).toBe(5 * 3000 + 2 * 15000 + 15000 + 500 + 3000 + 3000 + 3000 + 2 * 2000);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('variante et suppléments obligatoires', async () => {
    const t = (await open({ type: 'counter' })).json() as TicketDetail;
    const juice = catalog.products.find((p) => p.name === 'Jus maracuja');
    const carafe = catalog.variants.find((v) => v.productId === juice?.id && v.name === 'Carafe');
    const chicken = productId('Poulet braisé');
    const missing = await addItems(t.id, [{ productId: chicken }]);
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({ error: { code: 'MODIFIERS_REQUIRED' } });
    const frites = catalog.modifiers.find((m) => m.name === 'Frites')?.id;
    const mayo = catalog.modifiers.find((m) => m.name === 'Mayonnaise')?.id;
    const ok = await addItems(t.id, [
      { productId: juice?.id, variantId: carafe?.id },
      { productId: chicken, modifierIds: [frites, mayo] },
    ]);
    expect(ok.statusCode).toBe(200);
    const d = ok.json() as TicketDetail;
    expect(d.lines.map((l) => [l.name, l.unitPrice])).toEqual([
      ['Jus maracuja (Carafe)', 9000],
      ['Poulet braisé', 15000],
    ]);
    expect(d.net.CDF).toBe(9000 + 15000 + 500);
    // Supplément d'un groupe non proposé : refusé
    const bad = await addItems(t.id, [
      { productId: productId('Simba 72 cl'), modifierIds: [mayo] },
    ]);
    expect(bad.statusCode).toBe(400);
  });

  it('F7.3 : formule avec choix et supplément', async () => {
    const t = (await open({ type: 'counter' })).json() as TicketDetail;
    const lunch = catalog.combos.find((c) => c.name === 'Menu midi');
    const choice = (name: string) =>
      catalog.comboChoices.find((ch) => ch.productId === productId(name))?.id as string;
    const incomplete = await addItems(t.id, [
      { comboId: lunch?.id, choiceIds: [choice('Coca-Cola 33 cl')] },
    ]);
    expect(incomplete.json()).toMatchObject({ error: { code: 'COMBO_INCOMPLETE' } });
    const ok = await addItems(t.id, [
      {
        comboId: lunch?.id,
        choiceIds: [choice('Poisson braisé (tilapia)'), choice('Coca-Cola 33 cl')],
      },
    ]);
    const d = ok.json() as TicketDetail;
    expect(d.net.CDF).toBe(18000);
    expect(d.lines.filter((l) => l.parentLineId)).toHaveLength(2);
  });

  it('F7.7 : un article en rupture ne peut pas être commandé', async () => {
    const id = productId('Tembo 72 cl');
    await app.inject({
      method: 'PUT',
      url: `/api/catalog/products/${id}/availability`,
      headers: as('Gérant'),
      payload: { available: false },
    });
    const t = (await open({ type: 'counter' })).json() as TicketDetail;
    const res = await addItems(t.id, [{ productId: id }]);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'OUT_OF_STOCK' } });
  });

  it('droit pos.sell exigé', async () => {
    const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
    expect(users.length).toBeGreaterThan(0);
    const res = await app.inject({
      method: 'POST',
      url: '/api/tickets',
      payload: { type: 'counter' },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('F2.8 / F2.9 transferts, fusion, partage', () => {
  const post = (url: string, payload: object) =>
    app.inject({ method: 'POST', url, headers: as(), payload });

  async function tableWith(name: string, items: object[], covers = 2) {
    const t = (
      await open({ type: 'table', tableId: tableId(name), covers })
    ).json() as TicketDetail;
    return (await addItems(t.id, items)).json() as TicketDetail;
  }

  it('F2.8 : déplacer l’addition vers une table libre, refus si occupée', async () => {
    const a = await tableWith('1', [{ productId: productId('Frites') }]);
    await tableWith('2', [{ productId: productId('Frites') }]);
    const busy = await post(`/api/tickets/${a.id}/move`, { tableId: tableId('2') });
    expect(busy.json()).toMatchObject({ error: { code: 'TABLE_BUSY' } });
    const moved = (
      await post(`/api/tickets/${a.id}/move`, { tableId: tableId('VIP 1') })
    ).json() as TicketDetail;
    expect(moved.tableId).toBe(tableId('VIP 1'));
    // Prix figé : l'article déjà saisi ne change pas en VIP
    expect(moved.net.CDF).toBe(4000);
    const free = (
      await app.inject({ url: '/api/tickets', headers: as() })
    ).json() as TicketSummary[];
    expect(free.some((t) => t.tableId === tableId('1'))).toBe(false);
  });

  it('F2.8 : transfert partiel d’articles (avec formule) vers une table libre', async () => {
    const lunch = catalog.combos.find((c) => c.name === 'Menu midi');
    const choice = (name: string) =>
      catalog.comboChoices.find((ch) => ch.productId === productId(name))?.id as string;
    const a = await tableWith('3', [
      { productId: productId('Coca-Cola 33 cl'), quantity: 3 },
      {
        comboId: lunch?.id,
        choiceIds: [choice('Poisson braisé (tilapia)'), choice('Coca-Cola 33 cl')],
      },
    ]);
    expect(a.net.CDF).toBe(6000 + 18000);
    const coca = a.lines.find((l) => l.name === 'Coca-Cola 33 cl' && !l.parentLineId);
    const menu = a.lines.find((l) => l.comboId);
    const res = await post(`/api/tickets/${a.id}/transfer`, {
      items: [
        { lineId: coca?.id, quantity: 2 },
        { lineId: menu?.id, quantity: 1 },
      ],
      target: { tableId: tableId('4') },
    });
    expect(res.statusCode).toBe(200);
    const after = res.json() as TicketDetail;
    expect(after.net.CDF).toBe(2000);
    const list = (
      await app.inject({ url: '/api/tickets', headers: as() })
    ).json() as TicketSummary[];
    const b = list.find((t) => t.tableId === tableId('4'));
    expect(b?.net.CDF).toBe(4000 + 18000);
    // Total conservé au franc près
    expect((b?.net.CDF ?? 0) + after.net.CDF).toBe(a.net.CDF);
    const tooMany = await post(`/api/tickets/${a.id}/transfer`, {
      items: [{ lineId: coca?.id, quantity: 2 }],
      target: { tableId: tableId('4') },
    });
    expect(tooMany.json()).toMatchObject({ error: { code: 'QUANTITY_TOO_HIGH' } });
    expect(verifyAuditChain(h.db).ok).toBe(true);
    const actions = h.db
      .select()
      .from(auditLog)
      .all()
      .map((e) => e.action);
    expect(actions).toContain('ticket.transfer');
  });

  it('F2.9 : fusion de deux tables, couverts additionnés', async () => {
    const a = await tableWith('5', [{ productId: productId('Frites') }], 2);
    const b = await tableWith('6', [{ productId: productId('Whisky (verre)'), quantity: 2 }], 3);
    const merged = (
      await post(`/api/tickets/${a.id}/merge`, { sourceTicketId: b.id })
    ).json() as TicketDetail;
    expect(merged.net).toEqual({ CDF: 4000, USD: 1000 });
    expect(merged.covers).toBe(5);
    const list = (
      await app.inject({ url: '/api/tickets', headers: as() })
    ).json() as TicketSummary[];
    expect(list.some((t) => t.id === b.id)).toBe(false);
    const closed = await addItems(b.id, [{ productId: productId('Frites') }]);
    expect(closed.json()).toMatchObject({ error: { code: 'TICKET_CLOSED' } });
    const rows = h.db.select().from(syncOutbox).all();
    expect(rows.length).toBeGreaterThan(0);
  });

  it('F2.9 : partage en parts égales et par article, exact au franc et au cent', async () => {
    const a = await tableWith('7', [
      { productId: productId('Coca-Cola 33 cl'), quantity: 5 },
      { productId: productId('Whisky (verre)') },
    ]);
    const equal = (
      await post(`/api/tickets/${a.id}/split-preview`, { mode: 'equal', parts: 3 })
    ).json() as { parts: { CDF: number; USD: number }[] };
    expect(equal.parts).toEqual([
      { CDF: 3333, USD: 166 },
      { CDF: 3333, USD: 166 },
      { CDF: 3334, USD: 168 },
    ]);
    const coca = a.lines.find((l) => l.name === 'Coca-Cola 33 cl');
    const whisky = a.lines.find((l) => l.name === 'Whisky (verre)');
    const items = (
      await post(`/api/tickets/${a.id}/split-preview`, {
        mode: 'items',
        parts: 2,
        assignment: [
          { lineId: coca?.id, quantity: 2, part: 0 },
          { lineId: coca?.id, quantity: 3, part: 1 },
          { lineId: whisky?.id, quantity: 1, part: 1 },
        ],
      })
    ).json() as { parts: { CDF: number; USD: number }[] };
    expect(items.parts).toEqual([
      { CDF: 4000, USD: 0 },
      { CDF: 6000, USD: 500 },
    ]);
    const missing = await post(`/api/tickets/${a.id}/split-preview`, {
      mode: 'items',
      parts: 2,
      assignment: [{ lineId: coca?.id, quantity: 2, part: 0 }],
    });
    expect(missing.json()).toMatchObject({ error: { code: 'SPLIT_INVALID' } });
  });
});

describe('F2.10 / F2.11 remises, offerts, annulations', () => {
  const post = (url: string, payload: object, headers: Record<string, string> = as()) =>
    app.inject({ method: 'POST', url, headers, payload });

  async function approval(permission: string) {
    const users = (await app.inject('/api/auth/users')).json() as LoginUser[];
    const res = await post('/api/auth/approve', {
      userId: users.find((u) => u.name === 'Gérant')?.id,
      pin: '1111',
      permission,
    });
    return (res.json() as { approvalToken: string }).approvalToken;
  }

  async function counterWith(items: object[]) {
    const t = (await open({ type: 'counter' })).json() as TicketDetail;
    return (await addItems(t.id, items)).json() as TicketDetail;
  }

  it('F2.11 : retrait libre avant envoi, tracé au journal', async () => {
    const t = await counterWith([{ productId: productId('Coca-Cola 33 cl'), quantity: 3 }]);
    const line = t.lines[0];
    const res = await post(`/api/tickets/${t.id}/void`, { lineId: line?.id, quantity: 1 });
    expect(res.statusCode).toBe(200);
    expect((res.json() as TicketDetail).net.CDF).toBe(4000);
    const actions = h.db
      .select()
      .from(auditLog)
      .all()
      .map((e) => e.action);
    expect(actions).toContain('line.remove');
  });

  it('F2.11 : après envoi, motif + PIN responsable ; refus tracé', async () => {
    const t = await counterWith([{ productId: productId('Frites'), quantity: 2 }]);
    await post(`/api/tickets/${t.id}/send`, {});
    const lineId = t.lines[0]?.id;
    const noReason = await post(`/api/tickets/${t.id}/void`, { lineId, quantity: 1 });
    expect(noReason.json()).toMatchObject({ error: { code: 'REASON_REQUIRED' } });
    const denied = await post(`/api/tickets/${t.id}/void`, {
      lineId,
      quantity: 1,
      reason: 'Client parti',
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toMatchObject({ error: { code: 'PERMISSION_REQUIRED' } });
    const token = await approval('line.void_after_send');
    const ok = await post(
      `/api/tickets/${t.id}/void`,
      { lineId, quantity: 1, reason: 'Client parti' },
      { ...as(), 'x-approval': token },
    );
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as TicketDetail).net.CDF).toBe(4000);
    const entries = h.db.select().from(auditLog).all();
    expect(entries.map((e) => e.action)).toEqual(
      expect.arrayContaining(['permission.denied', 'approval.granted', 'line.void_after_send']),
    );
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('F2.10 : remise en % sur une ligne, offert, remise sur l’addition, annulation', async () => {
    const t = await counterWith([
      { productId: productId('Fufu + sombe') },
      { productId: productId('Coca-Cola 33 cl'), quantity: 3 },
      { productId: productId('Whisky (verre)') },
    ]);
    const poulet = t.lines.find((l) => l.name === 'Fufu + sombe');
    const coca = t.lines.find((l) => l.name === 'Coca-Cola 33 cl');
    // Serveur sans droit : refusé ; motif obligatoire
    const denied = await post(`/api/tickets/${t.id}/discounts`, {
      kind: 'free',
      lineId: coca?.id,
      reason: 'Client fidèle',
    });
    expect(denied.statusCode).toBe(403);
    const g = as('Gérant');
    const noReason = await post(
      `/api/tickets/${t.id}/discounts`,
      { kind: 'free', lineId: coca?.id },
      g,
    );
    expect(noReason.statusCode).toBe(400);

    let d = (
      await post(
        `/api/tickets/${t.id}/discounts`,
        { kind: 'percent', lineId: poulet?.id, rateBp: 1500, reason: 'Retard' },
        g,
      )
    ).json() as TicketDetail;
    expect(d.net.CDF).toBe(7000 - 1050 + 6000);
    const twice = await post(
      `/api/tickets/${t.id}/discounts`,
      { kind: 'percent', lineId: poulet?.id, rateBp: 1000, reason: 'Retard' },
      g,
    );
    expect(twice.json()).toMatchObject({ error: { code: 'DISCOUNT_EXISTS' } });
    d = (
      await post(
        `/api/tickets/${t.id}/discounts`,
        { kind: 'free', lineId: coca?.id, reason: 'Offert maison' },
        g,
      )
    ).json() as TicketDetail;
    expect(d.net.CDF).toBe(5950);
    // Montant fixe sur l'addition : ne touche que sa devise
    d = (
      await post(
        `/api/tickets/${t.id}/discounts`,
        { kind: 'amount', amount: 100, currency: 'USD', reason: 'Geste commercial' },
        g,
      )
    ).json() as TicketDetail;
    expect(d.net).toEqual({ CDF: 5950, USD: 400 });
    // Transfert refusé tant qu'une remise est posée (règle validée)
    const blocked = await post(
      `/api/tickets/${t.id}/transfer`,
      { items: [{ lineId: poulet?.id, quantity: 1 }], target: { tableId: tableId('1') } },
      g,
    );
    expect(blocked.json()).toMatchObject({ error: { code: 'DISCOUNT_PRESENT' } });
    const offered = d.discounts.find((x) => x.kind === 'free');
    d = (
      await post(`/api/tickets/${t.id}/discounts/${offered?.id}/cancel`, { reason: 'Erreur' }, g)
    ).json() as TicketDetail;
    expect(d.net.CDF).toBe(11950);
    const actions = h.db
      .select()
      .from(auditLog)
      .all()
      .map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining(['discount.apply', 'discount.free', 'discount.cancel']),
    );
  });

  it('F2.10 : un serveur obtient la remise avec le PIN du gérant', async () => {
    const t = await counterWith([{ productId: productId('Frites') }]);
    const token = await approval('discount.apply');
    const res = await post(
      `/api/tickets/${t.id}/discounts`,
      { kind: 'percent', rateBp: 5000, reason: 'Anniversaire' },
      { ...as(), 'x-approval': token },
    );
    expect(res.statusCode).toBe(200);
    expect((res.json() as TicketDetail).net.CDF).toBe(2000);
  });
});

describe('E3-8 traçabilité', () => {
  it('chaque action de prise de commande laisse une entrée chaînée au journal', async () => {
    const post = (url: string, payload: object, who = 'Gérant') =>
      app.inject({ method: 'POST', url, headers: as(who), payload });
    const a = (
      await open({ type: 'table', tableId: tableId('1'), covers: 2 })
    ).json() as TicketDetail;
    const b = (
      await open({ type: 'table', tableId: tableId('2'), covers: 1 })
    ).json() as TicketDetail;
    const withItems = (
      await addItems(a.id, [{ productId: productId('Frites'), quantity: 2 }])
    ).json() as TicketDetail;
    await addItems(b.id, [{ productId: productId('Fanta 33 cl') }]);
    const frites = withItems.lines[0]?.id;
    await post(`/api/tickets/${a.id}/send`, {}, 'Serveur');
    await post(
      `/api/tickets/${a.id}/transfer`,
      {
        items: [{ lineId: frites, quantity: 1 }],
        target: { ticketId: b.id },
      },
      'Serveur',
    );
    await post(`/api/tickets/${a.id}/merge`, { sourceTicketId: b.id }, 'Serveur');
    await post(`/api/tickets/${a.id}/move`, { tableId: tableId('3') }, 'Serveur');
    await post(`/api/tickets/${a.id}/void`, { lineId: frites, quantity: 1, reason: 'Plat raté' });
    const d = (
      await post(`/api/tickets/${a.id}/discounts`, { kind: 'free', reason: 'Offert maison' })
    ).json() as TicketDetail;
    await post(`/api/tickets/${a.id}/discounts/${d.discounts[0]?.id}/cancel`, { reason: 'Erreur' });

    const entries = h.db.select().from(auditLog).all();
    for (const action of [
      'ticket.open',
      'ticket.add_items',
      'ticket.send',
      'ticket.transfer',
      'ticket.merge',
      'ticket.move',
      'line.void_after_send',
      'discount.free',
      'discount.cancel',
    ]) {
      expect(entries.map((e) => e.action)).toContain(action);
    }
    expect(verifyAuditChain(h.db).ok).toBe(true);
    // Chaque écriture métier part aussi dans l'outbox de synchronisation
    expect(h.db.select().from(syncOutbox).all().length).toBeGreaterThan(entries.length);
  });
});
