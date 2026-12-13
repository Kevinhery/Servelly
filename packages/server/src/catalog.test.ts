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
  LoginResponse,
  LoginUser,
  Product,
  RealtimeEvent,
} from '@restokasa/shared';
import { buildServer } from './app';

let h: DatabaseHandle;
let app: FastifyInstance;
let users: Record<string, LoginUser>;
let owner: string;
let waiter: string;
let cashier: string;

async function token(name: string, pin: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { userId: users[name]?.id, pin },
  });
  expect(res.statusCode).toBe(200);
  return (res.json() as LoginResponse).token;
}

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

async function catalog(t = owner): Promise<CatalogResponse> {
  const res = await app.inject({ url: '/api/catalog', headers: bearer(t) });
  expect(res.statusCode).toBe(200);
  return res.json() as CatalogResponse;
}

function send(method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, t = owner) {
  return app.inject({
    method,
    url,
    headers: bearer(t),
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

beforeEach(async () => {
  h = openDatabase(':memory:');
  await seedDemo(h.db);
  app = await buildServer({ db: h.db, stationId: 'P1', version: 'test', logger: false });
  await app.ready();
  const list = (await app.inject('/api/auth/users')).json() as LoginUser[];
  users = Object.fromEntries(list.map((u) => [u.name, u]));
  owner = await token('Gérant', '1111');
  waiter = await token('Serveur', '3333');
  cashier = await token('Caissier', '2222');
});

afterEach(async () => {
  await app.close();
  h.close();
});

describe('F7.1 catalogue', () => {
  it('le catalogue de démo est lisible par tout utilisateur connecté', async () => {
    const c = await catalog(waiter);
    expect(c.zones.map((z) => z.name)).toEqual(['Salle', 'Terrasse', 'VIP']);
    expect(c.products.length).toBeGreaterThanOrEqual(15);
    expect(c.taxRates.find((t) => t.rateBp === 1600)).toBeDefined();
    const primus = c.products.find((p) => p.name === 'Primus 72 cl');
    expect(c.priceRules.filter((r) => r.productId === primus?.id)).toHaveLength(2);
  });

  it('sans connexion : 401', async () => {
    expect((await app.inject('/api/catalog')).statusCode).toBe(401);
  });

  it('crée une sous-famille et un produit ; audit + outbox dans la même transaction', async () => {
    const c = await catalog();
    const parent = c.families.find((f) => f.name === 'Boissons');
    const fam = await send('POST', '/api/catalog/families', {
      name: 'Cocktails',
      parentId: parent?.id,
      color: '#be185d',
    });
    expect(fam.statusCode).toBe(201);
    const familyId = (fam.json() as { id: string }).id;
    const res = await send('POST', '/api/catalog/products', {
      name: 'Mojito',
      familyId,
      basePrice: 800,
      currency: 'USD',
      taxRateId: c.taxRates[0]?.id,
      barcode: '5449000000996',
      photo: 'data:image/png;base64,iVBORw0KGgo=',
    });
    expect(res.statusCode).toBe(201);
    const created = res.json() as Product;
    expect(created).toMatchObject({
      name: 'Mojito',
      basePrice: 800,
      currency: 'USD',
      available: true,
    });

    const entry = h.db
      .select()
      .from(auditLog)
      .all()
      .find((e) => e.action === 'product.create');
    expect(entry?.entityId).toBe(created.id);
    expect(entry?.userId).toBe(users['Gérant']?.id);
    const outbox = h.db
      .select()
      .from(syncOutbox)
      .all()
      .filter((o) => o.rowId === created.id);
    expect(outbox).toHaveLength(1);
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('Lot D — ajoute seulement les familles proposées qui manquent ; droit catalogue', async () => {
    expect((await send('POST', '/api/catalog/starter-families', {}, waiter)).statusCode).toBe(403);
    const before = await catalog();
    const res = await send('POST', '/api/catalog/starter-families', {});
    expect(res.statusCode).toBe(200);
    const { added } = res.json() as { added: number };
    expect(added).toBeGreaterThan(0);
    const after = await catalog();
    expect(after.families).toHaveLength(before.families.length + added);
    // « Boissons » et « Cocktails » existaient : réutilisées, pas en double
    const drinks = after.families.filter((f) => f.name === 'Boissons' && f.parentId === null);
    expect(drinks).toHaveLength(1);
    expect(
      after.families.filter((f) => f.name === 'Cocktails' && f.parentId === drinks[0]?.id),
    ).toHaveLength(1);
    expect(after.families.some((f) => f.name === 'Glaces')).toBe(true);
    // Deuxième appel : rien à ajouter
    expect((await send('POST', '/api/catalog/starter-families', {})).json()).toEqual({ added: 0 });
    expect(verifyAuditChain(h.db).ok).toBe(true);
  });

  it('refuse un prix décimal (jamais de flottant pour l’argent)', async () => {
    const c = await catalog();
    const res = await send('POST', '/api/catalog/products', {
      name: 'X',
      familyId: c.families[0]?.id,
      basePrice: 12.5,
      currency: 'CDF',
      taxRateId: c.taxRates[0]?.id,
    });
    expect(res.statusCode).toBe(400);
  });

  it('refuse une référence inexistante (famille, TVA)', async () => {
    const c = await catalog();
    const res = await send('POST', '/api/catalog/products', {
      name: 'X',
      familyId: 'inconnue',
      basePrice: 100,
      currency: 'CDF',
      taxRateId: c.taxRates[0]?.id,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { code: 'INVALID_REFERENCE', details: { field: 'familyId' } },
    });
  });

  it('refuse un code-barres en double', async () => {
    const c = await catalog();
    const body = {
      name: 'A',
      familyId: c.families[0]?.id,
      basePrice: 100,
      currency: 'CDF',
      taxRateId: c.taxRates[0]?.id,
      barcode: '123456789',
    };
    expect((await send('POST', '/api/catalog/products', body)).statusCode).toBe(201);
    const dup = await send('POST', '/api/catalog/products', { ...body, name: 'B' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toMatchObject({ error: { code: 'DUPLICATE' } });
  });

  it('refuse une boucle de sous-familles', async () => {
    const c = await catalog();
    const drinks = c.families.find((f) => f.name === 'Boissons');
    const beers = c.families.find((f) => f.name === 'Bières');
    const res = await send('PUT', `/api/catalog/families/${drinks?.id}`, {
      name: 'Boissons',
      parentId: beers?.id,
    });
    expect(res.statusCode).toBe(400);
  });

  it('modification de prix tracée (avant / après)', async () => {
    const c = await catalog();
    const p = c.products.find((x) => x.name === 'Simba 72 cl') as Product;
    const { id, updatedAt: _u, available: _a, ...input } = p;
    void _u;
    void _a;
    const res = await send('PUT', `/api/catalog/products/${id}`, { ...input, basePrice: 3500 });
    expect(res.statusCode).toBe(200);
    const entry = h.db
      .select()
      .from(auditLog)
      .all()
      .find((e) => e.action === 'product.price_change');
    expect(JSON.parse(entry?.beforeJson ?? '{}')).toMatchObject({ basePrice: 3000 });
    expect(JSON.parse(entry?.afterJson ?? '{}')).toMatchObject({ basePrice: 3500 });
  });

  it('suppression logique ; une famille utilisée ne peut pas être supprimée', async () => {
    const c = await catalog();
    const beers = c.families.find((f) => f.name === 'Bières');
    expect((await send('DELETE', `/api/catalog/families/${beers?.id}`)).statusCode).toBe(409);
    const primus = c.products.find((p) => p.name === 'Primus 72 cl');
    expect((await send('DELETE', `/api/catalog/products/${primus?.id}`)).statusCode).toBe(204);
    const after = await catalog();
    expect(after.products.find((p) => p.id === primus?.id)).toBeUndefined();
    // Ses règles de prix partent avec lui
    expect(after.priceRules.filter((r) => r.productId === primus?.id)).toHaveLength(0);
    expect((await send('DELETE', `/api/catalog/products/${primus?.id}`)).statusCode).toBe(404);
  });

  it('droits contrôlés côté serveur : un serveur ne modifie pas le catalogue', async () => {
    const res = await send('POST', '/api/catalog/zones', { name: 'Jardin' }, waiter);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({
      error: { code: 'PERMISSION_REQUIRED', details: { permission: 'catalog.manage' } },
    });
  });
});

describe('F7.4 règles de prix', () => {
  it('refuse un deuxième happy hour qui chevauche le premier', async () => {
    const c = await catalog();
    const primus = c.products.find((p) => p.name === 'Primus 72 cl');
    const res = await send('POST', '/api/catalog/price-rules', {
      productId: primus?.id,
      startMinute: 18 * 60,
      endMinute: 20 * 60,
      price: 2000,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'PRICE_RULE_OVERLAP' } });
  });

  it('accepte une plage contiguë et refuse une règle incohérente', async () => {
    const c = await catalog();
    const primus = c.products.find((p) => p.name === 'Primus 72 cl');
    const ok = await send('POST', '/api/catalog/price-rules', {
      productId: primus?.id,
      startMinute: 19 * 60,
      endMinute: 21 * 60,
      price: 2800,
    });
    expect(ok.statusCode).toBe(201);
    const bad = await send('POST', '/api/catalog/price-rules', {
      productId: primus?.id,
      price: 2800,
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ error: { code: 'INVALID_PRICE_RULE' } });
  });

  it('une zone utilisée par une règle ne peut pas être supprimée', async () => {
    const c = await catalog();
    const vip = c.zones.find((z) => z.name === 'VIP');
    expect((await send('DELETE', `/api/catalog/zones/${vip?.id}`)).statusCode).toBe(409);
  });
});

describe('F7.2 variantes et suppléments', () => {
  it('le catalogue de démo contient variantes et suppléments liés', async () => {
    const c = await catalog(waiter);
    const juice = c.products.find((p) => p.name === 'Jus maracuja');
    expect(
      c.variants.filter((v) => v.productId === juice?.id).map((v) => [v.name, v.price]),
    ).toEqual([
      ['Verre', 3000],
      ['Carafe', 9000],
    ]);
    const chicken = c.products.find((p) => p.name === 'Poulet braisé');
    expect(c.productModifierGroups.filter((l) => l.productId === chicken?.id)).toHaveLength(2);
    expect(c.modifiers.find((m) => m.name === 'Mayonnaise')).toMatchObject({
      price: 500,
      currency: 'CDF',
    });
  });

  it('variante avec son prix complet et prix spécial propre à la variante', async () => {
    const c = await catalog();
    const wine = c.products.find((p) => p.name === 'Bouteille de vin');
    const v = await send('POST', '/api/catalog/variants', {
      productId: wine?.id,
      name: 'Verre',
      price: 600,
    });
    expect(v.statusCode).toBe(201);
    const variantId = (v.json() as { id: string }).id;
    const vip = c.zones.find((z) => z.name === 'VIP');
    const rule = await send('POST', '/api/catalog/price-rules', {
      productId: wine?.id,
      variantId,
      zoneId: vip?.id,
      price: 800,
    });
    expect(rule.statusCode).toBe(201);
    // Une variante d'un autre produit est refusée
    const beer = c.products.find((p) => p.name === 'Simba 72 cl');
    const wrong = await send('POST', '/api/catalog/price-rules', {
      productId: beer?.id,
      variantId,
      zoneId: vip?.id,
      price: 800,
    });
    expect(wrong.statusCode).toBe(400);
    // Supprimer la variante supprime ses prix spéciaux
    expect((await send('DELETE', `/api/catalog/variants/${variantId}`)).statusCode).toBe(204);
    expect((await catalog()).priceRules.some((r) => r.variantId === variantId)).toBe(false);
  });

  it('un supplément payant doit être dans la devise du produit', async () => {
    const c = await catalog();
    const g = await send('POST', '/api/catalog/modifier-groups', { name: 'Glaçons', maxSelect: 1 });
    const groupId = (g.json() as { id: string }).id;
    expect(
      (
        await send('POST', '/api/catalog/modifiers', {
          groupId,
          name: 'Citron',
          price: 50,
          currency: 'USD',
        })
      ).statusCode,
    ).toBe(201);
    const beer = c.products.find((p) => p.name === 'Simba 72 cl');
    const whisky = c.products.find((p) => p.name === 'Whisky (verre)');
    const bad = await send('POST', '/api/catalog/product-modifier-groups', {
      productId: beer?.id,
      groupId,
    });
    expect(bad.statusCode).toBe(409);
    expect(bad.json()).toMatchObject({ error: { code: 'CURRENCY_MISMATCH' } });
    const ok = await send('POST', '/api/catalog/product-modifier-groups', {
      productId: whisky?.id,
      groupId,
    });
    expect(ok.statusCode).toBe(201);
    // Le même groupe ne se lie pas deux fois
    const twice = await send('POST', '/api/catalog/product-modifier-groups', {
      productId: whisky?.id,
      groupId,
    });
    expect(twice.statusCode).toBe(409);
    // Supplément payant en CDF dans un groupe proposé sur un produit en USD : refusé
    const cdf = await send('POST', '/api/catalog/modifiers', {
      groupId,
      name: 'Sirop',
      price: 500,
      currency: 'CDF',
    });
    expect(cdf.statusCode).toBe(409);
    // Groupe encore utilisé : suppression refusée
    expect((await send('DELETE', `/api/catalog/modifier-groups/${groupId}`)).statusCode).toBe(409);
  });

  it('refuse un groupe avec un maximum inférieur au minimum', async () => {
    const res = await send('POST', '/api/catalog/modifier-groups', {
      name: 'X',
      minSelect: 3,
      maxSelect: 1,
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('F7.3 formules', () => {
  it('le Menu midi de démo : 2 étapes, poisson à +3 000 F', async () => {
    const c = await catalog(waiter);
    const lunch = c.combos.find((x) => x.name === 'Menu midi');
    expect(lunch).toMatchObject({ price: 15000, currency: 'CDF', available: true });
    const slots = c.comboSlots.filter((s) => s.comboId === lunch?.id);
    expect(slots.map((s) => s.name)).toEqual(['Plat', 'Boisson']);
    const fish = c.products.find((p) => p.name === 'Poisson braisé (tilapia)');
    expect(c.comboChoices.find((ch) => ch.productId === fish?.id)?.supplement).toBe(3000);
  });

  it('crée une formule ; un article dans une autre devise est refusé', async () => {
    const c = await catalog();
    const fam = c.families.find((f) => f.name === 'Spiritueux');
    const res = await send('POST', '/api/catalog/combos', {
      name: 'Soirée whisky',
      familyId: fam?.id,
      price: 2000,
      currency: 'USD',
    });
    expect(res.statusCode).toBe(201);
    const comboId = (res.json() as { id: string }).id;
    const slot = await send('POST', '/api/catalog/combo-slots', {
      comboId,
      name: 'Verre',
      maxSelect: 2,
    });
    const slotId = (slot.json() as { id: string }).id;
    const whisky = c.products.find((p) => p.name === 'Whisky (verre)');
    const beer = c.products.find((p) => p.name === 'Simba 72 cl');
    expect(
      (await send('POST', '/api/catalog/combo-choices', { slotId, productId: whisky?.id }))
        .statusCode,
    ).toBe(201);
    const bad = await send('POST', '/api/catalog/combo-choices', { slotId, productId: beer?.id });
    expect(bad.json()).toMatchObject({ error: { code: 'CURRENCY_MISMATCH' } });
    // Le whisky ne peut plus passer en CDF tant qu'il est dans la formule
    const { id, updatedAt: _u, available: _a, ...input } = whisky as Product;
    void _u;
    void _a;
    const change = await send('PUT', `/api/catalog/products/${id}`, {
      ...input,
      currency: 'CDF',
      basePrice: 15000,
    });
    expect(change.statusCode).toBe(409);
    // Supprimer la formule emporte étapes et choix
    expect((await send('DELETE', `/api/catalog/combos/${comboId}`)).statusCode).toBe(204);
    const after = await catalog();
    expect(after.comboSlots.some((s) => s.comboId === comboId)).toBe(false);
    expect(after.comboChoices.some((ch) => ch.slotId === slotId)).toBe(false);
  });

  it('modification du prix de la formule tracée', async () => {
    const c = await catalog();
    const lunch = c.combos.find((x) => x.name === 'Menu midi');
    const { id, updatedAt: _u, available: _a, ...input } = lunch as NonNullable<typeof lunch>;
    void _u;
    void _a;
    expect(
      (await send('PUT', `/api/catalog/combos/${id}`, { ...input, price: 16000 })).statusCode,
    ).toBe(200);
    const entry = h.db
      .select()
      .from(auditLog)
      .all()
      .find((e) => e.action === 'combo.price_change');
    expect(JSON.parse(entry?.afterJson ?? '{}')).toMatchObject({ price: 16000 });
  });
});

describe('F7.7 rupture diffusée en temps réel', () => {
  // Vrai client WebSocket (celui de Node), sur un port local éphémère
  let baseUrl = '';
  beforeEach(async () => {
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    baseUrl = address.replace('http', 'ws');
  });

  async function connect() {
    const ws = new WebSocket(`${baseUrl}/ws`);
    const events: RealtimeEvent[] = [];
    ws.addEventListener('message', (e) => events.push(JSON.parse(String(e.data)) as RealtimeEvent));
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('connexion /ws impossible')));
    });
    return { ws, events };
  }

  const waitFor = async (pred: () => boolean) => {
    for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(pred()).toBe(true);
  };

  it('la rupture est envoyée à tous les écrans connectés et disparaît du catalogue', async () => {
    const a = await connect();
    const b = await connect();
    const c = await catalog();
    const primus = c.products.find((p) => p.name === 'Primus 72 cl');
    // Le caissier a le droit de déclarer une rupture
    const res = await send(
      'PUT',
      `/api/catalog/products/${primus?.id}/availability`,
      { available: false },
      cashier,
    );
    expect(res.statusCode).toBe(200);
    const expected = { type: 'product.availability', productId: primus?.id, available: false };
    await waitFor(() => a.events.some((e) => e.type === 'product.availability'));
    await waitFor(() => b.events.some((e) => e.type === 'product.availability'));
    expect(a.events).toContainEqual(expected);
    expect(b.events).toContainEqual(expected);
    expect((await catalog(waiter)).products.find((p) => p.id === primus?.id)?.available).toBe(
      false,
    );
    expect(
      h.db
        .select()
        .from(auditLog)
        .all()
        .some((e) => e.action === 'product.out_of_stock'),
    ).toBe(true);
    a.ws.close();
    b.ws.close();
  });

  it('un serveur sans le droit ne peut pas déclarer de rupture', async () => {
    const c = await catalog();
    const res = await send(
      'PUT',
      `/api/catalog/products/${c.products[0]?.id}/availability`,
      { available: false },
      waiter,
    );
    expect(res.statusCode).toBe(403);
  });

  it('toute modification du catalogue prévient les écrans', async () => {
    const a = await connect();
    await send('POST', '/api/catalog/zones', { name: 'Jardin' });
    await waitFor(() => a.events.some((e) => e.type === 'catalog.changed'));
    a.ws.close();
  });
});
