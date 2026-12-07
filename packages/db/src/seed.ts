/**
 * Données de démonstration (pnpm db:seed).
 *
 * E0 : établissement, poste principal, 4 utilisateurs.
 * E2 : TVA, postes de préparation, 3 zones, familles et produits, avec un
 * happy hour (17 h – 19 h) et un prix VIP sur la bière, des variantes
 * (verre / carafe), des suppléments (accompagnement, sauce) et une formule
 * « Menu midi » (plat + boisson, poisson à +3 000 F).
 * Les tables de salle arrivent en E3.
 *
 * PIN de démo (à changer en production) :
 *   Gérant 1111 · Caissier 2222 (badge 900000000002) · Serveur 3333 · Serveuse 4444
 *   E18 (hôtel) : Réception 5555 · Ménage 6666, 2 types et 8 chambres
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { HybridLogicalClock, COST_SCALE, unitCostFromPrice } from '@restokasa/core';
import type { Db } from './connection';
import { hashPin } from './pin';
import { hashBadge } from './repositories/auth';
import type { USER_ROLES } from './schema';
import {
  combo,
  diningTable,
  room,
  roomRateWeekday,
  roomType,
  comboChoice,
  comboSlot,
  establishment,
  exchangeRate,
  prepStation,
  priceRule,
  product,
  modifier,
  modifierGroup,
  productFamily,
  productModifierGroup,
  productVariant,
  recipeLine,
  station,
  stockItem,
  stockMovement,
  unitConversion,
  warehouse,
  taxRate,
  user,
  zone,
} from './schema';
import { withTransaction } from './transaction';

export const DEMO_USERS: ReadonlyArray<{
  name: string;
  role: (typeof USER_ROLES)[number];
  pin: string;
  badge?: string;
}> = [
  { name: 'Gérant', role: 'owner', pin: '1111' },
  { name: 'Caissier', role: 'cashier', pin: '2222', badge: '900000000002' },
  { name: 'Serveur', role: 'waiter', pin: '3333' },
  { name: 'Serveuse', role: 'waiter', pin: '4444' },
];

export async function seedDemo(db: Db): Promise<{ created: boolean }> {
  const ctx = { stationId: 'P1', userId: null, hlc: new HybridLogicalClock('P1') };
  if (db.select().from(establishment).all().length > 0) {
    // Base créée avant E2 : on complète seulement le catalogue
    const added = seedDemoCatalog(db, ctx);
    seedDemoCombo(db, ctx);
    seedDemoFloor(db, ctx);
    seedDemoRate(db, ctx);
    seedDemoStock(db, ctx);
    await seedDemoStay(db, ctx);
    return { created: added };
  }

  const pinHashes = await Promise.all(DEMO_USERS.map((u) => hashPin(u.pin)));

  withTransaction(db, ctx, (tx) => {
    const est = tx.insert(establishment, {
      name: 'Servelly Démo — Bar-Restaurant',
      address: 'Avenue Mama Yemo, Lubumbashi',
      mainCurrency: 'CDF',
      cashRoundingCdf: 50,
      cashRoundingUsd: 100,
    });
    tx.audit({
      action: 'establishment.create',
      entity: 'establishment',
      entityId: est.id,
      after: est,
    });

    const main = tx.insert(station, {
      name: 'Caisse principale',
      type: 'main',
      numberSeries: 'P1',
    });
    tx.audit({ action: 'station.create', entity: 'station', entityId: main.id, after: main });

    DEMO_USERS.forEach((u, i) => {
      const created = tx.insert(user, {
        name: u.name,
        role: u.role,
        pinHash: pinHashes[i] as string,
        badgeCode: u.badge ? hashBadge(u.badge) : null,
      });
      // Le hachage du PIN n'est jamais copié dans le journal
      const { pinHash: _omit, badgeCode: _badge, ...safe } = created;
      void _omit;
      void _badge;
      tx.audit({ action: 'user.create', entity: 'user', entityId: created.id, after: safe });
    });
  });
  seedDemoCatalog(db, ctx);
  seedDemoCombo(db, ctx);
  seedDemoFloor(db, ctx);
  seedDemoRate(db, ctx);
  seedDemoStock(db, ctx);
  await seedDemoStay(db, ctx);
  return { created: true };
}

/** E18 — utilisateurs de l'hôtel (PIN de démo) */
export const DEMO_STAY_USERS: ReadonlyArray<{ name: string; role: (typeof USER_ROLES)[number]; pin: string }> = [
  { name: 'Réception', role: 'receptionist', pin: '5555' },
  { name: 'Ménage', role: 'housekeeping', pin: '6666' },
];

/** E18 — réception, ménage, types de chambre et chambres de démonstration */
async function seedDemoStay(db: Db, ctx: Parameters<typeof withTransaction>[1]): Promise<void> {
  const users = db.select({ role: user.role }).from(user).all();
  const missing = DEMO_STAY_USERS.filter((u) => !users.some((x) => x.role === u.role));
  const hashes = await Promise.all(missing.map((u) => hashPin(u.pin)));
  const seedRooms = db.select().from(roomType).all().length === 0;
  if (missing.length === 0 && !seedRooms) return;
  withTransaction(db, ctx, (tx) => {
    missing.forEach((u, i) => {
      const created = tx.insert(user, { name: u.name, role: u.role, pinHash: hashes[i] as string });
      tx.audit({
        action: 'user.create',
        entity: 'user',
        entityId: created.id,
        after: { name: created.name, role: created.role },
      });
    });
    if (!seedRooms) return;
    const types = [
      { name: 'Standard', capacity: 2, color: 'sky', sortOrder: 1, currency: 'USD' as const, basePrice: 5000, passageHours: 3, passagePrice: 1500, passageExtraHour: 500 },
      { name: 'Suite', capacity: 3, color: 'violet', sortOrder: 2, currency: 'USD' as const, basePrice: 9000, passageHours: 3, passagePrice: 2500, passageExtraHour: 800 },
    ].map((t) => tx.insert(roomType, t));
    const [standard, suite] = types as [(typeof types)[number], (typeof types)[number]];
    const layout: ReadonlyArray<[string, string, string, number, string[]]> = [
      ['101', standard.id, '1er étage', 2, ['Climatisation', 'TV']],
      ['102', standard.id, '1er étage', 2, ['Climatisation', 'TV']],
      ['103', standard.id, '1er étage', 2, ['Ventilateur']],
      ['104', standard.id, '1er étage', 2, ['Climatisation']],
      ['201', standard.id, '2e étage', 2, ['Climatisation', 'TV', 'Balcon']],
      ['202', standard.id, '2e étage', 2, ['Climatisation', 'TV']],
      ['203', suite.id, '2e étage', 3, ['Climatisation', 'TV', 'Minibar', 'Salon']],
      ['301', suite.id, '3e étage', 4, ['Climatisation', 'TV', 'Minibar', 'Balcon']],
    ];
    layout.forEach(([number, roomTypeId, floor, capacity, amenities], i) => {
      tx.insert(room, { number, roomTypeId, floor, capacity, amenities: JSON.stringify(amenities), sortOrder: i });
    });
    // Tarifs de démo : vendredi et samedi un peu plus chers
    for (const [typeId, extra] of [[standard.id, 1000], [suite.id, 2000]] as const) {
      const base = typeId === standard.id ? 5000 : 9000;
      for (const weekday of [5, 6]) tx.insert(roomRateWeekday, { roomTypeId: typeId, weekday, price: base + extra });
    }
    tx.audit({ action: 'room.seed', entity: 'room', after: { rooms: layout.length } });
  });
}

/** Icônes des familles de démo (F16.6) */
const DEMO_ICONS: Record<string, string> = {
  Bières: 'beer',
  Sucrés: 'drink',
  Spiritueux: 'cocktail',
  Grillades: 'grill',
  Plats: 'main',
};

/** Familles et produits de démo : [famille, couleur, poste, produits [nom, prix, devise]] */
const DEMO_CATALOG: ReadonlyArray<
  [string, string, 'bar' | 'kitchen', ReadonlyArray<[string, number, 'CDF' | 'USD']>]
> = [
  [
    'Bières',
    '#ca8a04',
    'bar',
    [
      ['Primus 72 cl', 3000, 'CDF'],
      ['Simba 72 cl', 3000, 'CDF'],
      ['Tembo 72 cl', 3500, 'CDF'],
      ['Heineken 33 cl', 4000, 'CDF'],
    ],
  ],
  [
    'Sucrés',
    '#dc2626',
    'bar',
    [
      ['Coca-Cola 33 cl', 2000, 'CDF'],
      ['Fanta 33 cl', 2000, 'CDF'],
      ['Eau 50 cl', 1500, 'CDF'],
      ['Jus maracuja', 3000, 'CDF'],
    ],
  ],
  [
    'Spiritueux',
    '#7c3aed',
    'bar',
    [
      ['Whisky (verre)', 500, 'USD'],
      ['Vodka (verre)', 400, 'USD'],
      ['Bouteille de vin', 2500, 'USD'],
    ],
  ],
  [
    'Grillades',
    '#c2410c',
    'kitchen',
    [
      ['Brochettes de chèvre', 8000, 'CDF'],
      ['Poulet braisé', 15000, 'CDF'],
      ['Poisson braisé (tilapia)', 18000, 'CDF'],
    ],
  ],
  [
    'Plats',
    '#15803d',
    'kitchen',
    [
      ['Fufu + sombe', 7000, 'CDF'],
      ['Riz + haricots', 6000, 'CDF'],
      ['Frites', 4000, 'CDF'],
      ['Chikwangue', 2000, 'CDF'],
    ],
  ],
];

/** Ajoute le catalogue de démo si aucun taux de TVA n'existe encore. */
function seedDemoCatalog(db: Db, ctx: Parameters<typeof withTransaction>[1]): boolean {
  if (db.select().from(taxRate).all().length > 0) return false;
  withTransaction(db, ctx, (tx) => {
    const vat = tx.insert(taxRate, { label: 'TVA 16 %', rateBp: 1600 });
    tx.insert(taxRate, { label: 'Exonéré', rateBp: 0 });
    const posts = {
      bar: tx.insert(prepStation, { name: 'Bar', warnMinutes: 5, lateMinutes: 10, sortOrder: 1 }),
      kitchen: tx.insert(prepStation, {
        name: 'Cuisine',
        warnMinutes: 15,
        lateMinutes: 25,
        sortOrder: 2,
      }),
    };
    tx.insert(zone, { name: 'Salle', color: '#0369a1', sortOrder: 1 });
    tx.insert(zone, { name: 'Terrasse', color: '#15803d', sortOrder: 2 });
    const vip = tx.insert(zone, { name: 'VIP', color: '#a16207', sortOrder: 3 });
    const drinks = tx.insert(productFamily, {
      name: 'Boissons',
      color: '#0e7490',
      icon: 'drink',
      sortOrder: 1,
    });
    const food = tx.insert(productFamily, {
      name: 'Cuisine',
      color: '#c2410c',
      icon: 'main',
      sortOrder: 2,
    });
    // F7.2 — suppléments : accompagnement obligatoire (1 choix), sauces facultatives
    const side = tx.insert(modifierGroup, { name: 'Accompagnement', minSelect: 1, maxSelect: 1 });
    ['Frites', 'Riz', 'Plantain', 'Chikwangue'].forEach((m, i) =>
      tx.insert(modifier, { groupId: side.id, name: m, price: 0, currency: 'CDF', sortOrder: i }),
    );
    const sauce = tx.insert(modifierGroup, { name: 'Sauce', minSelect: 0, maxSelect: 2 });
    tx.insert(modifier, { groupId: sauce.id, name: 'Pili-pili', price: 0, currency: 'CDF' });
    tx.insert(modifier, {
      groupId: sauce.id,
      name: 'Mayonnaise',
      price: 500,
      currency: 'CDF',
      sortOrder: 1,
    });
    let count = 0;
    DEMO_CATALOG.forEach(([name, color, post, items], i) => {
      const family = tx.insert(productFamily, {
        name,
        color,
        parentId: post === 'bar' ? drinks.id : food.id,
        icon: DEMO_ICONS[name] ?? null,
        sortOrder: i,
      });
      items.forEach(([productName, price, currency], j) => {
        const p = tx.insert(product, {
          name: productName,
          familyId: family.id,
          basePrice: price,
          currency,
          taxRateId: vat.id,
          prepStationId: posts[post].id,
          sortOrder: j,
        });
        count++;
        if (productName === 'Jus maracuja') {
          // F7.2 — variantes avec prix complet
          tx.insert(productVariant, { productId: p.id, name: 'Verre', price: 3000, sortOrder: 0 });
          tx.insert(productVariant, { productId: p.id, name: 'Carafe', price: 9000, sortOrder: 1 });
        }
        if (post === 'kitchen' && name === 'Grillades') {
          tx.insert(productModifierGroup, { productId: p.id, groupId: side.id });
          tx.insert(productModifierGroup, { productId: p.id, groupId: sauce.id, sortOrder: 1 });
        }
        if (productName === 'Primus 72 cl') {
          // Happy hour 17 h – 19 h et prix VIP (F7.4)
          tx.insert(priceRule, {
            productId: p.id,
            startMinute: 17 * 60,
            endMinute: 19 * 60,
            price: 2500,
            label: 'Happy hour',
          });
          tx.insert(priceRule, { productId: p.id, zoneId: vip.id, price: 4000, label: 'VIP' });
        }
      });
    });
    tx.audit({ action: 'catalog.seed', entity: 'product', after: { products: count } });
  });
  return true;
}

export function defaultDatabasePath(): string {
  return (
    process.env['RESTOKASA_DB'] ??
    fileURLToPath(new URL('../../../data/restokasa.db', import.meta.url))
  );
}

/** Formule de démo, ajoutée aussi aux bases créées avant les formules. */
function seedDemoCombo(db: Db, ctx: Parameters<typeof withTransaction>[1]): void {
  if (db.select().from(combo).all().length > 0) return;
  const plats = db
    .select()
    .from(productFamily)
    .all()
    .find((f) => f.name === 'Plats');
  const products = db.select().from(product).all();
  if (!plats) return;
  withTransaction(db, ctx, (tx) => {
    // F7.3 — formule « Menu midi » : 15 000 F pour 1 plat + 1 boisson
    const lunch = tx.insert(combo, {
      name: 'Menu midi',
      familyId: plats.id,
      price: 15000,
      currency: 'CDF',
      color: '#0f766e',
    });
    const dish = tx.insert(comboSlot, { comboId: lunch.id, name: 'Plat', sortOrder: 0 });
    const drink = tx.insert(comboSlot, { comboId: lunch.id, name: 'Boisson', sortOrder: 1 });
    (
      [
        [dish.id, 'Fufu + sombe', 0],
        [dish.id, 'Riz + haricots', 0],
        [dish.id, 'Poisson braisé (tilapia)', 3000],
        [drink.id, 'Coca-Cola 33 cl', 0],
        [drink.id, 'Fanta 33 cl', 0],
        [drink.id, 'Eau 50 cl', 0],
      ] as const
    ).forEach(([slotId, n, supplement], i) => {
      const p = products.find((x) => x.name === n);
      if (p) tx.insert(comboChoice, { slotId, productId: p.id, supplement, sortOrder: i });
    });
    tx.audit({ action: 'combo.seed', entity: 'combo', entityId: lunch.id });
  });
}

/** Jeton de menu QR (E11) : aléatoire, non devinable */
export const newQrToken = (): string => randomBytes(12).toString('base64url');

/** Plan de salle de démo : 15 tables réparties en 3 zones (E3). */
function seedDemoFloor(db: Db, ctx: Parameters<typeof withTransaction>[1]): void {
  if (db.select().from(diningTable).all().length > 0) return;
  const zones = db.select().from(zone).all();
  const byName = (n: string) => zones.find((z) => z.name === n);
  const layout: ReadonlyArray<
    [string, string, number, number, 'square' | 'round' | 'rect', number]
  > = [
    ['Salle', '1', 60, 60, 'square', 4],
    ['Salle', '2', 240, 60, 'square', 4],
    ['Salle', '3', 420, 60, 'square', 4],
    ['Salle', '4', 600, 60, 'round', 2],
    ['Salle', '5', 60, 300, 'rect', 6],
    ['Salle', '6', 300, 300, 'rect', 6],
    ['Salle', '7', 560, 300, 'round', 4],
    ['Salle', '8', 780, 300, 'round', 4],
    ['Terrasse', '9', 80, 100, 'round', 4],
    ['Terrasse', '10', 300, 100, 'round', 4],
    ['Terrasse', '11', 520, 100, 'round', 4],
    ['Terrasse', '12', 740, 100, 'rect', 8],
    ['VIP', 'VIP 1', 100, 150, 'rect', 6],
    ['VIP', 'VIP 2', 400, 150, 'rect', 6],
    ['VIP', 'VIP 3', 700, 150, 'square', 4],
  ];
  withTransaction(db, ctx, (tx) => {
    let count = 0;
    for (const [zoneName, name, x, y, shape, capacity] of layout) {
      const z = byName(zoneName);
      if (!z) continue;
      tx.insert(diningTable, {
        zoneId: z.id,
        name,
        x,
        y,
        shape,
        capacity,
        width: shape === 'rect' ? 180 : 110,
        height: 110,
        qrToken: newQrToken(),
      });
      count++;
    }
    tx.audit({ action: 'floor.seed', entity: 'dining_table', after: { tables: count } });
  });
}

/** Taux de démo : 1 USD = 2 850 CDF (exemple de SPEC F3.1), saisi par le gérant (E4). */
function seedDemoRate(db: Db, ctx: Parameters<typeof withTransaction>[1]): void {
  if (db.select().from(exchangeRate).all().length > 0) return;
  const owner = db
    .select()
    .from(user)
    .all()
    .find((u) => u.role === 'owner');
  if (!owner) return;
  withTransaction(db, ctx, (tx) => {
    const row = tx.insert(exchangeRate, {
      rateScaled: 28_500_000,
      validFrom: new Date(0).toISOString(),
      enteredBy: owner.id,
    });
    tx.audit({
      action: 'exchange_rate.set',
      entity: 'exchange_rate',
      entityId: row.id,
      after: row,
    });
  });
}

/**
 * E8 — dépôt « Magasin », quelques articles de stock avec conversions,
 * fiches techniques et stock de départ (entrées).
 * [article, unité, conversions, seuil, niveau voulu, unité d'achat, coût, produits liés [nom, quantité], stock de départ]
 */
const DEMO_STOCK: ReadonlyArray<{
  name: string;
  unit: 'ml' | 'g' | 'piece';
  conversions: ReadonlyArray<[string, number]>;
  min: number;
  target: number;
  purchaseUnit: string | null;
  currency: 'CDF' | 'USD';
  costScaled: number;
  recipes: ReadonlyArray<[string, number]>;
  initial: number;
}> = [
  {
    name: 'Primus 72 cl',
    unit: 'piece',
    conversions: [['casier', 12]],
    min: 24,
    target: 72,
    purchaseUnit: 'casier',
    currency: 'CDF',
    costScaled: 1800 * COST_SCALE,
    recipes: [['Primus 72 cl', 1]],
    initial: 60,
  },
  {
    name: 'Coca-Cola 33 cl',
    unit: 'piece',
    conversions: [['casier', 24]],
    min: 24,
    target: 48,
    purchaseUnit: 'casier',
    currency: 'CDF',
    costScaled: 1100 * COST_SCALE,
    recipes: [['Coca-Cola 33 cl', 1]],
    initial: 48,
  },
  {
    name: 'Whisky',
    unit: 'ml',
    conversions: [
      ['bouteille', 750],
      ['verre', 50],
    ],
    min: 1500,
    target: 4500,
    purchaseUnit: 'bouteille',
    currency: 'USD',
    costScaled: unitCostFromPrice(2000, 750),
    recipes: [['Whisky (verre)', 50]],
    initial: 3000,
  },
  {
    name: 'Vodka',
    unit: 'ml',
    conversions: [
      ['bouteille', 750],
      ['verre', 50],
    ],
    min: 1500,
    target: 4500,
    purchaseUnit: 'bouteille',
    currency: 'USD',
    costScaled: unitCostFromPrice(1200, 750),
    recipes: [['Vodka (verre)', 50]],
    initial: 1500,
  },
  {
    name: 'Poulet entier',
    unit: 'piece',
    conversions: [],
    min: 5,
    target: 15,
    purchaseUnit: null,
    currency: 'CDF',
    costScaled: 9000 * COST_SCALE,
    recipes: [['Poulet braisé', 1]],
    initial: 12,
  },
];

function seedDemoStock(db: Db, ctx: Parameters<typeof withTransaction>[1]): void {
  if (db.select().from(warehouse).all().length > 0) return;
  const products = db.select().from(product).all();
  withTransaction(db, ctx, (tx) => {
    const store = tx.insert(warehouse, { name: 'Magasin', isDefault: true, sortOrder: 0 });
    for (const item of DEMO_STOCK) {
      const row = tx.insert(stockItem, {
        name: item.name,
        baseUnit: item.unit,
        minLevel: item.min,
        targetLevel: item.target,
        purchaseUnit: item.purchaseUnit,
        costCurrency: item.currency,
        costScaled: item.costScaled,
      });
      for (const [name, factor] of item.conversions) {
        tx.insert(unitConversion, { stockItemId: row.id, name, factor });
      }
      for (const [productName, quantity] of item.recipes) {
        const p = products.find((x) => x.name === productName);
        if (p) tx.insert(recipeLine, { ownerType: 'product', ownerId: p.id, stockItemId: row.id, quantity });
      }
      tx.insert(stockMovement, {
        stockItemId: row.id,
        warehouseId: store.id,
        type: 'entry',
        quantity: item.initial,
        unitCostScaled: item.costScaled,
        costCurrency: item.currency,
        reason: 'Stock de départ (démonstration)',
        orderLineId: null,
        creditNoteId: null,
        inventoryId: null,
        groupId: null,
        userId: null,
      });
    }
    tx.audit({ action: 'stock.seed', entity: 'warehouse', entityId: store.id, after: { items: DEMO_STOCK.length } });
  });
}
