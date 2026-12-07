/**
 * E10 — ventes détaillées pour les rapports (F13.1 → F13.4, F12.4).
 *
 * `sale_line` est une PROJECTION locale, recalculable, comme l'instantané du
 * stock (CLAUDE.md §5) : chaque poste la remplit à partir des tickets payés et
 * des avoirs qu'il a (y compris ceux reçus par la synchronisation). Elle n'est
 * jamais synchronisée (pas d'outbox) : aucun risque de doublon entre postes.
 * Une ligne n'est jamais modifiée ; l'index unique interdit les doublons.
 *
 * Montants entiers en unité mineure ; signe négatif pour un avoir.
 */
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const SALE_LINE_KINDS = ['sale', 'credit_note'] as const;

export const saleLine = sqliteTable(
  'sale_line',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: SALE_LINE_KINDS }).notNull(),
    /** Règle 1 — jour du paiement (vente) ou de l'avoir */
    at: text('at').notNull(),
    /** Jour et heure locaux du poste (AAAA-MM-JJ, 0 → 23), figés au calcul : pas de conversion à la lecture (règle 12) */
    day: text('day').notNull(),
    hour: integer('hour').notNull(),
    ticketId: text('ticket_id').notNull(),
    ticketNumber: text('ticket_number').notNull(),
    orderLineId: text('order_line_id').notNull(),
    /** Avoir à l'origine ('' pour une vente : l'index unique reste simple) */
    creditNoteId: text('credit_note_id').notNull().default(''),
    /** Poste où la vente (ou l'avoir) a été faite */
    saleStationId: text('sale_station_id').notNull(),
    /** Règle 4 — serveur de l'addition au moment du paiement */
    waiterId: text('waiter_id').notNull(),
    /** Celui qui a encaissé (ou fait l'avoir) */
    cashierId: text('cashier_id').notNull(),
    productId: text('product_id'),
    variantId: text('variant_id'),
    comboId: text('combo_id'),
    familyId: text('family_id'),
    name: text('name').notNull(),
    quantity: integer('quantity').notNull(),
    currency: text('currency', { enum: ['CDF', 'USD'] }).notNull(),
    gross: integer('gross').notNull(),
    discount: integer('discount').notNull(),
    /** Net TTC, remises de ligne ET d'addition déduites */
    net: integer('net').notNull(),
    netHt: integer('net_ht').notNull(),
    taxRateBp: integer('tax_rate_bp').notNull(),
    /** Règle 2 — taux enregistré sur le paiement */
    rateScaled: integer('rate_scaled').notNull(),
    netCdf: integer('net_cdf').notNull(),
    netHtCdf: integer('net_ht_cdf').notNull(),
    /** Règle 6 — coût au moment de la vente (mouvements de stock) */
    costCdf: integer('cost_cdf').notNull(),
    costUsd: integer('cost_usd').notNull(),
    costInCdf: integer('cost_in_cdf').notNull(),
    /** Aucune sortie de stock : produit « sans fiche » */
    noRecipe: integer('no_recipe', { mode: 'boolean' }).notNull(),
  },
  (t) => [
    uniqueIndex('sale_line_unique').on(t.kind, t.orderLineId, t.creditNoteId),
    index('sale_line_at_idx').on(t.at),
    index('sale_line_ticket_idx').on(t.ticketId),
    index('sale_line_credit_note_idx').on(t.creditNoteId),
  ],
);

/**
 * Totaux par jour local et par axe (aucun, heure, poste, serveur, famille,
 * produit, TVA), tenus à jour en même temps que `sale_line` (même
 * transaction locale). Cache recalculable, jamais synchronisé : sert aux
 * rapports sur de longues périodes (règle 12 : un an en moins de 3 s).
 */
export const saleDayTotal = sqliteTable(
  'sale_day_total',
  {
    day: text('day').notNull(),
    dim: text('dim').notNull(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    quantity: integer('quantity').notNull(),
    grossCdf: integer('gross_cdf').notNull(),
    grossUsd: integer('gross_usd').notNull(),
    discountCdf: integer('discount_cdf').notNull(),
    discountUsd: integer('discount_usd').notNull(),
    netCdf: integer('net_cdf').notNull(),
    netUsd: integer('net_usd').notNull(),
    netHtCdf: integer('net_ht_cdf').notNull(),
    netHtUsd: integer('net_ht_usd').notNull(),
    creditedCdf: integer('credited_cdf').notNull(),
    creditedUsd: integer('credited_usd').notNull(),
    netInCdf: integer('net_in_cdf').notNull(),
    netHtInCdf: integer('net_ht_in_cdf').notNull(),
    costInCdf: integer('cost_in_cdf').notNull(),
    tickets: integer('tickets').notNull(),
    noRecipe: integer('no_recipe').notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.dim, t.key] })],
);
