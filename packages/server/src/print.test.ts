import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  openDatabase,
  prepStation,
  printJob,
  seedDemo,
  station,
  type DatabaseHandle,
} from '@restokasa/db';
import type { PrinterTransport } from '@restokasa/printing';
import type { CatalogResponse, LoginResponse, LoginUser, TicketDetail } from '@restokasa/shared';
import { buildServer } from './app';
import { printerTransport } from './print';

let h: DatabaseHandle;
let app: FastifyInstance;
let clock: Date;
let catalog: CatalogResponse;
let users: LoginUser[];
const tokens: Record<string, string> = {};
/** Imprimantes simulées : flux reçus par adresse ; `down` = imprimante éteinte */
const printed = new Map<string, Uint8Array[]>();
const down = new Set<string>();

const fakeTransport = (target: string): PrinterTransport => ({
  async send(data) {
    if (down.has(target)) throw new Error('ECONNREFUSED');
    printed.set(target, [...(printed.get(target) ?? []), data]);
  },
});

beforeEach(async () => {
  printed.clear();
  down.clear();
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  // Imprimante du poste et du bar (cuisine sans imprimante : écran cuisine en E6)
  h.db.update(station).set({ receiptPrinter: 'tcp:192.168.1.50' }).run();
  const bar = h.db
    .select()
    .from(prepStation)
    .all()
    .find((p) => p.name === 'Bar');
  if (bar) {
    h.sqlite
      .prepare('UPDATE prep_station SET printer = ? WHERE id = ?')
      .run('tcp:192.168.1.60', bar.id);
  }
  clock = new Date(2026, 11, 7, 12, 0);
  app = await buildServer({
    db: h.db,
    stationId: 'P1',
    version: 'test',
    logger: false,
    now: () => clock,
    printTransport: fakeTransport,
    printQueueIntervalMs: false,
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
});

afterEach(async () => {
  await app.close();
  h.close();
});

const as = (name = 'Caissier') => ({ authorization: `Bearer ${tokens[name]}` });
const productId = (name: string) => catalog.products.find((p) => p.name === name)?.id as string;
const post = (url: string, payload: object, headers: Record<string, string> = as()) =>
  app.inject({ method: 'POST', url, headers, payload });
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
const jobs = () => h.db.select().from(printJob).all();

async function counterTicket() {
  const t = (await post('/api/tickets', { type: 'counter' })).json() as TicketDetail;
  return (
    await post(`/api/tickets/${t.id}/items`, {
      items: [
        { productId: productId('Primus 72 cl'), quantity: 2 },
        { productId: productId('Fufu + sombe'), quantity: 1 },
      ],
    })
  ).json() as TicketDetail;
}

describe('adresse d’imprimante', () => {
  it('reconnaît réseau, Windows et fichier ; refuse le reste', () => {
    expect(printerTransport('tcp:192.168.1.50').constructor.name).toBe('TcpTransport');
    expect(printerTransport('win:EPSON').constructor.name).toBe('WindowsRawTransport');
    expect(printerTransport('file:C:\\tmp\\out.bin').constructor.name).toBe('FileTransport');
    expect(() => printerTransport('http://exemple.com')).toThrow();
  });
});

describe('F3.7 note, ticket et facture', () => {
  it('note avant paiement sur l’imprimante du poste, tracée', async () => {
    const t = await counterTicket();
    const res = await post(`/api/tickets/${t.id}/print`, { kind: 'bill' });
    expect(res.statusCode).toBe(200);
    await app.print.processQueue();
    const out = printed.get('tcp:192.168.1.50') ?? [];
    expect(out).toHaveLength(1);
    const body = text(out[0] as Uint8Array);
    expect(body).toContain(`NOTE ${t.number}`);
    expect(body).toContain('Primus 72 cl');
    expect(body).toMatch(/Total CDF\s+13 000 FC/);
    const audit = h.db.select().from(auditLog).all();
    expect(audit.some((a) => a.action === 'ticket.print.bill')).toBe(true);
  });

  it('ticket payé : paiements et rendu ; la 2ᵉ impression est un duplicata', async () => {
    const t = await counterTicket();
    expect((await post(`/api/tickets/${t.id}/print`, { kind: 'receipt' })).json()).toMatchObject({
      error: { code: 'TICKET_NOT_PAID' },
    });
    const paid = await post(`/api/tickets/${t.id}/payments`, {
      method: 'cash',
      currency: 'CDF',
      amount: 20_000,
    });
    expect(paid.statusCode).toBe(200);
    await post(`/api/tickets/${t.id}/print`, { kind: 'receipt' });
    await post(`/api/tickets/${t.id}/print`, { kind: 'receipt' });
    await app.print.processQueue();
    const [first, second] = (printed.get('tcp:192.168.1.50') ?? []).map(text);
    expect(first).toContain(`TICKET ${t.number}`);
    expect(first).toMatch(/Esp.ces\s+20 000 FC/);
    expect(first).toMatch(/Rendu\s+7 000 FC/);
    expect(first).not.toContain('DUPLICATA');
    expect(second).toContain('DUPLICATA');
    // La note n'existe plus une fois payé
    expect((await post(`/api/tickets/${t.id}/print`, { kind: 'bill' })).statusCode).toBe(409);
  });

  it('facture nominative : client obligatoire ; un serveur ne réimprime pas un ticket', async () => {
    const t = await counterTicket();
    await post(`/api/tickets/${t.id}/payments`, {
      method: 'cash',
      currency: 'CDF',
      amount: 13_000,
    });
    expect((await post(`/api/tickets/${t.id}/print`, { kind: 'invoice' })).statusCode).toBe(400);
    const ok = await post(`/api/tickets/${t.id}/print`, {
      kind: 'invoice',
      customer: { name: 'Société Kivu SARL', lines: ['NIF A1234567B'] },
    });
    expect(ok.statusCode).toBe(200);
    const denied = await post(`/api/tickets/${t.id}/print`, { kind: 'receipt' }, as('Serveur'));
    expect(denied.statusCode).toBe(403);
    await app.print.processQueue();
    expect(text((printed.get('tcp:192.168.1.50') ?? [])[0] as Uint8Array)).toContain(
      'Client : Soci',
    );
  });

  it('sans imprimante réglée : message clair', async () => {
    h.db.update(station).set({ receiptPrinter: null }).run();
    const t = await counterTicket();
    expect((await post(`/api/tickets/${t.id}/print`, { kind: 'bill' })).json()).toMatchObject({
      error: { code: 'NO_PRINTER' },
    });
  });
});

describe('F4.2 bons de préparation à l’envoi', () => {
  it('un bon pour le bar (boissons seulement, sans prix) ; rien pour la cuisine sans imprimante', async () => {
    const t = await counterTicket();
    await post(`/api/tickets/${t.id}/send`, {});
    await app.print.processQueue();
    const bar = printed.get('tcp:192.168.1.60') ?? [];
    expect(bar).toHaveLength(1);
    const body = text(bar[0] as Uint8Array);
    expect(body).toContain('BAR');
    expect(body).toContain('2 x Primus 72 cl');
    expect(body).not.toContain('Fufu');
    expect(body).not.toContain('FC');
    // Renvoyer sans nouvel article n'imprime rien de plus
    await post(`/api/tickets/${t.id}/send`, {});
    await app.print.processQueue();
    expect(printed.get('tcp:192.168.1.60')).toHaveLength(1);
  });
});

describe('file d’impression persistante', () => {
  it('imprimante éteinte : le bon attend, est réessayé, puis sort dans l’ordre', async () => {
    down.add('tcp:192.168.1.50');
    const t = await counterTicket();
    await post(`/api/tickets/${t.id}/print`, { kind: 'bill' });
    await post(`/api/tickets/${t.id}/print`, { kind: 'bill' });
    expect(await app.print.processQueue()).toEqual({ printed: 0, failed: 1 });
    let pending = (await app.inject({ url: '/api/print/jobs', headers: as() })).json() as Array<{
      status: string;
      lastError: string;
    }>;
    expect(pending).toHaveLength(2);
    expect(pending.some((j) => j.lastError === 'ECONNREFUSED')).toBe(true);

    // Rallumée : pas avant le délai de relance, puis tout part
    down.clear();
    expect((await app.print.processQueue()).printed).toBe(1); // le 2ᵉ, jamais essayé
    clock = new Date(clock.getTime() + 6000);
    expect((await app.print.processQueue()).printed).toBe(1);
    pending = (
      await app.inject({ url: '/api/print/jobs', headers: as() })
    ).json() as typeof pending;
    expect(pending).toHaveLength(0);
    expect(jobs().every((j) => j.status === 'done')).toBe(true);
  });

  it('après 6 échecs : signalé en échec, relance manuelle possible', async () => {
    down.add('tcp:192.168.1.50');
    const t = await counterTicket();
    await post(`/api/tickets/${t.id}/print`, { kind: 'bill' });
    for (let i = 0; i < 6; i++) {
      await app.print.processQueue();
      clock = new Date(clock.getTime() + 6 * 60_000);
    }
    const [job] = jobs();
    expect(job?.status).toBe('failed');
    down.clear();
    expect((await app.print.processQueue()).printed).toBe(0);
    // Reconnexion après le saut d'horloge (la session expire après inactivité)
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { userId: users.find((u) => u.name === 'Caissier')?.id, pin: '2222' },
    });
    tokens['Caissier'] = (login.json() as LoginResponse).token;
    const retry = await app.inject({
      method: 'POST',
      url: `/api/print/jobs/${job?.id}/retry`,
      headers: as(),
    });
    expect(retry.statusCode).toBe(200);
    await app.print.processQueue();
    expect(jobs()[0]?.status).toBe('done');
  });
});

describe('F14.3 réglages d’impression', () => {
  it('le gérant règle l’imprimante, la largeur, l’en-tête et le pied ; le caissier ne peut pas', async () => {
    const settings = {
      receiptPrinter: 'tcp:192.168.1.70:9100',
      paperWidth: 58,
      receiptHeader: 'Tél. +243 81 000 0000',
      receiptFooter: 'Merci, à bientôt !',
    };
    const denied = await app.inject({
      method: 'PUT',
      url: '/api/settings/printing',
      headers: as(),
      payload: settings,
    });
    expect(denied.statusCode).toBe(403);
    const bad = await app.inject({
      method: 'PUT',
      url: '/api/settings/printing',
      headers: as('Gérant'),
      payload: { ...settings, receiptPrinter: 'http://exemple.com' },
    });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({
      method: 'PUT',
      url: '/api/settings/printing',
      headers: as('Gérant'),
      payload: settings,
    });
    expect(ok.json()).toEqual(settings);
    const t = await counterTicket();
    await post(`/api/tickets/${t.id}/print`, { kind: 'bill' });
    await app.print.processQueue();
    const body = text((printed.get('tcp:192.168.1.70:9100') ?? [])[0] as Uint8Array);
    expect(body).toContain('+243 81 000 0000');
    expect(body).toContain('bient');
    // 58 mm : 32 colonnes au plus
    expect(
      body.split('\n').some((l) => l.includes('-'.repeat(32)) && !l.includes('-'.repeat(33))),
    ).toBe(true);
    expect(
      h.db
        .select()
        .from(auditLog)
        .all()
        .some((a) => a.action === 'settings.printing'),
    ).toBe(true);
  });

  it('page d’essai sur une imprimante donnée', async () => {
    const res = await post('/api/settings/printing/test', { target: 'tcp:10.0.0.9' }, as('Gérant'));
    expect(res.statusCode).toBe(200);
    await app.print.processQueue();
    expect(text((printed.get('tcp:10.0.0.9') ?? [])[0] as Uint8Array)).toContain('Essai');
  });
});
