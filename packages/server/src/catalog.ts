/**
 * Routes du catalogue (E2 : F7.1, F7.4, F7.5, F7.7).
 *
 * Route fine : valider (Zod) → vérifier le droit → écrire dans UNE
 * transaction avec audit + outbox → diffuser l'événement temps réel.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  findOverlappingRule,
  PricingError,
  validatePriceRule,
  type HybridLogicalClock,
  type PriceRule,
} from '@restokasa/core';
import {
  countLive,
  findLive,
  listCatalog,
  listPriceRules,
  priceRule,
  prepStation,
  product,
  productFamily,
  taxRate,
  withTransaction,
  zone,
  type BusinessTx,
  type Db,
  type LiveTable,
} from '@restokasa/db';
import {
  availabilityInputSchema,
  familyInputSchema,
  prepStationInputSchema,
  priceRuleInputSchema,
  productInputSchema,
  taxRateInputSchema,
  zoneInputSchema,
  type CatalogResponse,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import { AppError } from './errors';
import type { RealtimeHub } from './realtime';

export interface CatalogOptions {
  db: Db;
  stationId: string;
  hlc: HybridLogicalClock;
  now?: () => Date;
  auth: AuthApi;
  realtime: RealtimeHub;
}

interface EntityConfig {
  /** Segment d'URL : /api/catalog/<path> */
  path: string;
  /** Nom d'entité dans le journal d'audit */
  entity: string;
  table: LiveTable;
  schema: z.ZodType<Record<string, unknown>>;
  /** Contrôles métier avant écriture (références, chevauchements) */
  check?: (tx: BusinessTx, values: Record<string, unknown>, id: string | null) => void;
  /** Refus de suppression si l'enregistrement est encore utilisé */
  inUse?: (db: Db, id: string) => boolean;
  /** Suppressions en cascade (dans la même transaction) */
  cascade?: (tx: BusinessTx, id: string) => void;
}

const idParams = z.object({ id: z.string().min(1) });

const notFound = () => new AppError(404, 'NOT_FOUND', 'errors.notFound');
const invalidReference = (field: string) =>
  new AppError(400, 'INVALID_REFERENCE', 'errors.invalidReference', { field });

function requireLive(db: Db, table: LiveTable, id: unknown, field: string): void {
  if (typeof id === 'string' && !findLive(db, table, id)) throw invalidReference(field);
}

/** Erreur SQLite de contrainte d'unicité (code-barres en double). */
function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}

export function registerCatalog(app: FastifyInstance, options: CatalogOptions): void {
  const { db, auth, realtime } = options;
  const now = options.now ?? (() => new Date());

  const write = <R>(request: FastifyRequest, fn: (tx: BusinessTx) => R): R => {
    try {
      return withTransaction(
        db,
        {
          stationId: options.stationId,
          userId: request.auth?.user.id ?? null,
          hlc: options.hlc,
          now,
        },
        fn,
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(409, 'DUPLICATE_BARCODE', 'errors.duplicateBarcode');
      }
      throw err;
    }
  };

  /** Personne qui a validé, si l'utilisateur n'avait pas le droit (F12.3) */
  const approvedBy = (request: FastifyRequest) => request.auth?.approvedBy?.id ?? null;

  const checkPriceRule: EntityConfig['check'] = (tx, values, id) => {
    const p = findLive(tx.db, product, values['productId'] as string);
    if (!p) throw invalidReference('productId');
    requireLive(tx.db, zone, values['zoneId'], 'zoneId');
    // Les variantes arrivent avec E2-2 : seule la règle « produit » est acceptée
    if (values['variantId'] !== null) throw invalidReference('variantId');
    const candidate = { ...(values as unknown as PriceRule), id: id ?? '' };
    try {
      validatePriceRule(candidate);
    } catch (err) {
      if (err instanceof PricingError) {
        throw new AppError(400, 'INVALID_PRICE_RULE', 'errors.invalidPriceRule', {
          reason: err.message,
        });
      }
      throw err;
    }
    const overlap = findOverlappingRule(candidate, listPriceRules(tx.db, p.id));
    if (overlap) {
      throw new AppError(409, 'PRICE_RULE_OVERLAP', 'errors.priceRuleOverlap', {
        ruleId: overlap.id,
      });
    }
  };

  const entities: EntityConfig[] = [
    {
      path: 'tax-rates',
      entity: 'tax_rate',
      table: taxRate,
      schema: taxRateInputSchema,
      inUse: (d, id) => countLive(d, product, product.taxRateId, id) > 0,
    },
    {
      path: 'prep-stations',
      entity: 'prep_station',
      table: prepStation,
      schema: prepStationInputSchema,
      inUse: (d, id) => countLive(d, product, product.prepStationId, id) > 0,
    },
    {
      path: 'zones',
      entity: 'zone',
      table: zone,
      schema: zoneInputSchema,
      inUse: (d, id) => countLive(d, priceRule, priceRule.zoneId, id) > 0,
    },
    {
      path: 'families',
      entity: 'product_family',
      table: productFamily,
      schema: familyInputSchema,
      check: (tx, values, id) => {
        // Sous-famille : le parent doit exister et ne pas créer de boucle
        let parentId = values['parentId'] as string | null;
        const seen = new Set<string>(id ? [id] : []);
        while (parentId) {
          if (seen.has(parentId)) throw invalidReference('parentId');
          seen.add(parentId);
          const parent = findLive(tx.db, productFamily, parentId);
          if (!parent) throw invalidReference('parentId');
          parentId = parent.parentId;
        }
      },
      inUse: (d, id) =>
        countLive(d, product, product.familyId, id) > 0 ||
        countLive(d, productFamily, productFamily.parentId, id) > 0,
    },
    {
      path: 'products',
      entity: 'product',
      table: product,
      schema: productInputSchema,
      check: (tx, values) => {
        requireLive(tx.db, productFamily, values['familyId'], 'familyId');
        requireLive(tx.db, taxRate, values['taxRateId'], 'taxRateId');
        requireLive(tx.db, prepStation, values['prepStationId'], 'prepStationId');
      },
      cascade: (tx, id) => {
        for (const r of listPriceRules(tx.db, id)) tx.softDelete(priceRule, r.id);
      },
    },
    {
      path: 'price-rules',
      entity: 'price_rule',
      table: priceRule,
      schema: priceRuleInputSchema,
      check: checkPriceRule,
    },
  ];

  // Lecture : tout utilisateur connecté (les serveurs en ont besoin pour vendre)
  app.get('/api/catalog', { preHandler: auth.requireAuth }, async (): Promise<CatalogResponse> => {
    const rows = listCatalog(db);
    return {
      taxRates: rows.taxRates.map(({ id, updatedAt, label, rateBp }) => ({
        id,
        updatedAt,
        label,
        rateBp,
      })),
      prepStations: rows.prepStations.map(
        ({ id, updatedAt, name, printer, warnMinutes, lateMinutes, sortOrder }) => ({
          id,
          updatedAt,
          name,
          printer,
          warnMinutes,
          lateMinutes,
          sortOrder,
        }),
      ),
      zones: rows.zones.map(({ id, updatedAt, name, color, sortOrder }) => ({
        id,
        updatedAt,
        name,
        color,
        sortOrder,
      })),
      families: rows.families.map(({ id, updatedAt, name, parentId, color, sortOrder }) => ({
        id,
        updatedAt,
        name,
        parentId,
        color,
        sortOrder,
      })),
      products: rows.products.map((p) => ({
        id: p.id,
        updatedAt: p.updatedAt,
        name: p.name,
        familyId: p.familyId,
        basePrice: p.basePrice,
        currency: p.currency,
        taxRateId: p.taxRateId,
        photo: p.photo,
        color: p.color,
        barcode: p.barcode,
        prepStationId: p.prepStationId,
        available: p.available,
        sortOrder: p.sortOrder,
      })),
      priceRules: rows.priceRules.map((r) => ({
        id: r.id,
        updatedAt: r.updatedAt,
        productId: r.productId,
        variantId: r.variantId,
        zoneId: r.zoneId,
        startMinute: r.startMinute,
        endMinute: r.endMinute,
        daysMask: r.daysMask,
        price: r.price,
        label: r.label,
      })),
    };
  });

  const manage = { preHandler: auth.requirePermission('catalog.manage') };

  for (const cfg of entities) {
    const base = `/api/catalog/${cfg.path}`;

    app.post(base, manage, async (request, reply) => {
      const values = cfg.schema.parse(request.body);
      const row = write(request, (tx) => {
        cfg.check?.(tx, values, null);
        const created = tx.insert(cfg.table, values as never) as { id: string };
        tx.audit({
          action: `${cfg.entity}.create`,
          entity: cfg.entity,
          entityId: created.id,
          after: { ...values, approvedBy: approvedBy(request) },
        });
        return created;
      });
      realtime.broadcast({ type: 'catalog.changed' });
      return reply.status(201).send(row);
    });

    app.put(`${base}/:id`, manage, async (request) => {
      const { id } = idParams.parse(request.params);
      const values = cfg.schema.parse(request.body);
      const row = write(request, (tx) => {
        const before = findLive(tx.db, cfg.table, id) as Record<string, unknown> | undefined;
        if (!before) throw notFound();
        cfg.check?.(tx, values, id);
        const updated = tx.update(cfg.table, id, values as never) as Record<string, unknown>;
        // « Modification de prix » tracée à part (CLAUDE.md §5)
        const priceField =
          cfg.entity === 'product' ? 'basePrice' : cfg.entity === 'price_rule' ? 'price' : null;
        const priceChanged = priceField !== null && before[priceField] !== updated[priceField];
        tx.audit({
          action: priceChanged ? `${cfg.entity}.price_change` : `${cfg.entity}.update`,
          entity: cfg.entity,
          entityId: id,
          before: pick(before, Object.keys(values)),
          after: { ...values, approvedBy: approvedBy(request) },
        });
        return updated;
      });
      realtime.broadcast({ type: 'catalog.changed' });
      return row;
    });

    app.delete(`${base}/:id`, manage, async (request, reply) => {
      const { id } = idParams.parse(request.params);
      write(request, (tx) => {
        const before = findLive(tx.db, cfg.table, id) as Record<string, unknown> | undefined;
        if (!before) throw notFound();
        if (cfg.inUse?.(tx.db, id)) throw new AppError(409, 'IN_USE', 'errors.inUse');
        cfg.cascade?.(tx, id);
        tx.softDelete(cfg.table, id);
        tx.audit({
          action: `${cfg.entity}.delete`,
          entity: cfg.entity,
          entityId: id,
          before: pick(
            before,
            Object.keys(before).filter((k) => k !== 'photo'),
          ),
          after: { approvedBy: approvedBy(request) },
        });
      });
      realtime.broadcast({ type: 'catalog.changed' });
      return reply.status(204).send();
    });
  }

  // F7.7 — rupture / retour en stock, diffusé à tous les écrans
  app.put(
    '/api/catalog/products/:id/availability',
    { preHandler: auth.requirePermission('product.availability') },
    async (request) => {
      const { id } = idParams.parse(request.params);
      const { available } = availabilityInputSchema.parse(request.body);
      const changed = write(request, (tx) => {
        const before = findLive(tx.db, product, id);
        if (!before) throw notFound();
        if (before.available === available) return false;
        tx.update(product, id, { available });
        tx.audit({
          action: available ? 'product.back_in_stock' : 'product.out_of_stock',
          entity: 'product',
          entityId: id,
          before: { available: before.available },
          after: { available, approvedBy: approvedBy(request) },
        });
        return true;
      });
      if (changed) realtime.broadcast({ type: 'product.availability', productId: id, available });
      return { id, available };
    },
  );
}

function pick(row: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]]));
}
