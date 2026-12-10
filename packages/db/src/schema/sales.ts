/**
 * Tickets (additions) et lignes de commande (E3 : F2.3 → F2.13).
 *
 * Règles (CLAUDE.md §5) :
 * - montants entiers en unité mineure, prix et TVA FIGÉS à l'ajout ;
 * - lignes, suppléments et remises en ajout seul : une annulation ou un
 *   transfert ajoute une ligne négative liée à la ligne d'origine ;
 * - seul l'en-tête du ticket (statut, table, couverts) est modifiable.
 */
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { combo, modifier, product, productVariant, zone } from './catalog';
import { commonColumns } from './common';
import { diningTable } from './floor';
import { user } from './tables';

const currency = (name: string) => text(name, { enum: ['CDF', 'USD'] }).notNull();

export const TICKET_TYPES = ['table', 'counter', 'tab', 'kiosk'] as const;
export const TICKET_STATUSES = ['open', 'bill_requested', 'paid', 'void'] as const;
export const KITCHEN_STATUSES = ['pending', 'sent', 'ready', 'served'] as const;

export const ticket = sqliteTable(
  'ticket',
  {
    ...commonColumns,
    /** Numéro affiché : série du poste + séquence continue (`P1-000042`) */
    number: text('number').notNull(),
    series: text('series').notNull(),
    seq: integer('seq').notNull(),
    type: text('type', { enum: TICKET_TYPES }).notNull(),
    tableId: text('table_id').references(() => diningTable.id),
    /** Zone figée à l'ouverture (prix par zone, F7.4) */
    zoneId: text('zone_id').references(() => zone.id),
    /** Onglet bar : nom du client (F2.13) */
    tabName: text('tab_name'),
    waiterId: text('waiter_id')
      .notNull()
      .references(() => user.id),
    covers: integer('covers').notNull().default(1),
    /** Note libre de l'addition, visible en salle et en cuisine (F16.6) */
    note: text('note'),
    status: text('status', { enum: TICKET_STATUSES }).notNull().default('open'),
    openedAt: text('opened_at').notNull(),
    closedAt: text('closed_at'),
    /** Poste propriétaire : seul lui modifie le ticket hors ligne */
    ownerStationId: text('owner_station_id').notNull(),
    /** Ticket fusionné dans un autre (F2.9) */
    mergedIntoId: text('merged_into_id'),
    /** E9 (règle 10) — client rattaché à l'addition (sans lien de clé : la table client est définie après) */
    customerId: text('customer_id'),
  },
  (t) => [
    uniqueIndex('ticket_series_seq_unique').on(t.series, t.seq),
    index('ticket_status_idx').on(t.status),
    index('ticket_table_idx').on(t.tableId),
    index('ticket_closed_at_idx').on(t.closedAt),
    // E7 (règle 5) : une table peut avoir deux additions ouvertes après une
    // coupure réseau ; le serveur n'en ouvre qu'une quand le réseau marche
    index('ticket_open_table_idx')
      .on(t.tableId)
      .where(
        sql`table_id IS NOT NULL AND status IN ('open', 'bill_requested') AND deleted_at IS NULL`,
      ),
  ],
);

export const orderLine = sqliteTable(
  'order_line',
  {
    ...commonColumns,
    ticketId: text('ticket_id')
      .notNull()
      .references(() => ticket.id),
    productId: text('product_id').references(() => product.id),
    variantId: text('variant_id').references(() => productVariant.id),
    /** Ligne « formule » (prix fixe) ; ses articles ont parent_line_id */
    comboId: text('combo_id').references(() => combo.id),
    parentLineId: text('parent_line_id'),
    /** Libellé figé (le produit peut être renommé ensuite) */
    name: text('name').notNull(),
    /** Négatif pour une annulation ou un transfert sortant */
    quantity: integer('quantity').notNull(),
    /** Prix unitaire TTC figé ; pour un article de formule : le supplément */
    unitPrice: integer('unit_price').notNull(),
    currency: currency('currency'),
    taxRateBp: integer('tax_rate_bp').notNull(),
    /** Étape de service (1 = entrées / tout de suite, 2 = plats…) */
    course: integer('course').notNull().default(1),
    comment: text('comment'),
    prepStationId: text('prep_station_id'),
    kitchenStatus: text('kitchen_status', { enum: KITCHEN_STATUSES }).notNull().default('pending'),
    sentAt: text('sent_at'),
    /** F4.4 — déclarée prête par l'écran cuisine */
    readyAt: text('ready_at'),
    /** Ligne d'origine compensée par cette ligne négative */
    reversesLineId: text('reverses_line_id'),
    /** Motif : annulation, transfert… */
    reason: text('reason'),
    /** Personne / part pour le partage par article (F2.9) */
    seat: integer('seat'),
    userId: text('user_id').references(() => user.id),
  },
  (t) => [
    index('order_line_ticket_idx').on(t.ticketId),
    index('order_line_reverses_idx').on(t.reversesLineId),
  ],
);

export const orderLineModifier = sqliteTable(
  'order_line_modifier',
  {
    ...commonColumns,
    lineId: text('line_id')
      .notNull()
      .references(() => orderLine.id),
    modifierId: text('modifier_id').references(() => modifier.id),
    name: text('name').notNull(),
    /** Prix figé par unité de la ligne (devise de la ligne) */
    price: integer('price').notNull(),
  },
  (t) => [index('order_line_modifier_line_idx').on(t.lineId)],
);

export const DISCOUNT_KINDS = ['percent', 'amount', 'free'] as const;

/** F2.10 — remise ou offert, sur une ligne ou sur toute l'addition */
export const discount = sqliteTable(
  'discount',
  {
    ...commonColumns,
    ticketId: text('ticket_id')
      .notNull()
      .references(() => ticket.id),
    lineId: text('line_id').references(() => orderLine.id),
    kind: text('kind', { enum: DISCOUNT_KINDS }).notNull(),
    /** % en points de base (1 000 = 10 %) */
    rateBp: integer('rate_bp'),
    /** Montant fixe en unité mineure */
    amount: integer('amount'),
    currency: text('currency', { enum: ['CDF', 'USD'] }),
    reason: text('reason').notNull(),
    grantedBy: text('granted_by')
      .notNull()
      .references(() => user.id),
    /** Remise annulée par une autre entrée (ajout seul) */
    cancelsDiscountId: text('cancels_discount_id'),
  },
  (t) => [index('discount_ticket_idx').on(t.ticketId)],
);

/** E11 (F5.1–F5.3) — commandes des clients (menu QR, borne) en attente d'un serveur */
export const CUSTOMER_ORDER_SOURCES = ['qr', 'kiosk'] as const;
export const CUSTOMER_ORDER_STATUSES = ['pending', 'accepted', 'refused'] as const;

export const customerOrder = sqliteTable(
  'customer_order',
  {
    ...commonColumns,
    source: text('source', { enum: CUSTOMER_ORDER_SOURCES }).notNull(),
    /** Menu QR : table du client */
    tableId: text('table_id'),
    /** Borne : prénom du client, ou son numéro */
    label: text('label'),
    /** Numéro affiché au client */
    number: integer('number').notNull(),
    /** Articles demandés : [{ productId, variantId, quantity }] (prix jamais repris d'ici) */
    itemsJson: text('items_json').notNull(),
    note: text('note'),
    status: text('status', { enum: CUSTOMER_ORDER_STATUSES }).notNull().default('pending'),
    ticketId: text('ticket_id'),
    deviceId: text('device_id'),
    handledBy: text('handled_by'),
    reason: text('reason'),
  },
  (t) => [index('customer_order_status_idx').on(t.status)],
);
