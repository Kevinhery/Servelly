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
  combo,
  comboChoice,
  comboSlot,
  findLive,
  listCatalog,
  listLiveBy,
  modifier,
  modifierGroup,
  productModifierGroup,
  productVariant,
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
  catalogResponseSchema,
  comboChoiceInputSchema,
  comboInputSchema,
  comboSlotInputSchema,
  modifierGroupInputSchema,
  modifierInputSchema,
  productModifierGroupInputSchema,
  variantInputSchema,
  familyInputSchema,
  prepStationInputSchema,
  priceRuleInputSchema,
  productInputSchema,
  taxRateInputSchema,
  zoneInputSchema,
  type CatalogResponse,
} from '@restokasa/shared';
import type { AuthApi } from './auth';
import {
  applyCatalogImport,
  buildCatalogWorkbook,
  parseCatalogWorkbook,
  type ImportIssue,
  type ImportSummary,
} from './catalog-excel';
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
        // Code-barres en double, ou groupe de suppléments déjà lié au produit
        throw new AppError(409, 'DUPLICATE', 'errors.duplicate');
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
    // Règle d'une variante : la variante doit appartenir au produit
    const variantId = values['variantId'] as string | null;
    if (variantId !== null && findLive(tx.db, productVariant, variantId)?.productId !== p.id) {
      throw invalidReference('variantId');
    }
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

  /**
   * Règle validée par le gérant : un produit, ses variantes et ses suppléments
   * payants sont dans la même devise (pas de conversion cachée).
   */
  const currencyMismatch = () => new AppError(409, 'CURRENCY_MISMATCH', 'errors.currencyMismatch');

  const paidCurrencies = (d: Db, groupId: string): Set<string> =>
    new Set(
      listLiveBy(d, modifier, modifier.groupId, groupId)
        .filter((m) => m.price > 0)
        .map((m) => m.currency),
    );

  const productCurrencies = (d: Db, groupId: string): Set<string> =>
    new Set(
      listLiveBy(d, productModifierGroup, productModifierGroup.groupId, groupId)
        .map((link) => findLive(d, product, link.productId)?.currency)
        .filter((c): c is 'CDF' | 'USD' => c !== undefined),
    );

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
        countLive(d, combo, combo.familyId, id) > 0 ||
        countLive(d, productFamily, productFamily.parentId, id) > 0,
    },
    {
      path: 'products',
      entity: 'product',
      table: product,
      schema: productInputSchema,
      check: (tx, values, id) => {
        requireLive(tx.db, productFamily, values['familyId'], 'familyId');
        requireLive(tx.db, taxRate, values['taxRateId'], 'taxRateId');
        requireLive(tx.db, prepStation, values['prepStationId'], 'prepStationId');
        if (!id) return;
        // Un produit proposé dans une formule garde la devise de la formule
        for (const choice of listLiveBy(tx.db, comboChoice, comboChoice.productId, id)) {
          const slot = findLive(tx.db, comboSlot, choice.slotId);
          const parent = slot ? findLive(tx.db, combo, slot.comboId) : undefined;
          if (parent && parent.currency !== values['currency']) throw currencyMismatch();
        }
        // Changement de devise : les suppléments payants proposés doivent suivre
        for (const link of listLiveBy(
          tx.db,
          productModifierGroup,
          productModifierGroup.productId,
          id,
        )) {
          for (const c of paidCurrencies(tx.db, link.groupId)) {
            if (c !== values['currency']) throw currencyMismatch();
          }
        }
      },
      cascade: (tx, id) => {
        for (const c of listLiveBy(tx.db, comboChoice, comboChoice.productId, id)) {
          tx.softDelete(comboChoice, c.id);
        }
        for (const r of listPriceRules(tx.db, id)) tx.softDelete(priceRule, r.id);
        for (const v of listLiveBy(tx.db, productVariant, productVariant.productId, id)) {
          for (const c of listLiveBy(tx.db, comboChoice, comboChoice.variantId, v.id)) {
            tx.softDelete(comboChoice, c.id);
          }
          tx.softDelete(productVariant, v.id);
        }
        for (const l of listLiveBy(
          tx.db,
          productModifierGroup,
          productModifierGroup.productId,
          id,
        )) {
          tx.softDelete(productModifierGroup, l.id);
        }
      },
    },
    {
      path: 'variants',
      entity: 'product_variant',
      table: productVariant,
      schema: variantInputSchema,
      check: (tx, values, id) => {
        requireLive(tx.db, product, values['productId'], 'productId');
        const before = id ? findLive(tx.db, productVariant, id) : undefined;
        if (before && before.productId !== values['productId']) throw invalidReference('productId');
      },
      cascade: (tx, id) => {
        for (const r of listLiveBy(tx.db, priceRule, priceRule.variantId, id)) {
          tx.softDelete(priceRule, r.id);
        }
        for (const c of listLiveBy(tx.db, comboChoice, comboChoice.variantId, id)) {
          tx.softDelete(comboChoice, c.id);
        }
      },
    },
    {
      path: 'modifier-groups',
      entity: 'modifier_group',
      table: modifierGroup,
      schema: modifierGroupInputSchema,
      inUse: (d, id) => countLive(d, productModifierGroup, productModifierGroup.groupId, id) > 0,
      cascade: (tx, id) => {
        for (const m of listLiveBy(tx.db, modifier, modifier.groupId, id)) {
          tx.softDelete(modifier, m.id);
        }
      },
    },
    {
      path: 'modifiers',
      entity: 'modifier',
      table: modifier,
      schema: modifierInputSchema,
      check: (tx, values) => {
        requireLive(tx.db, modifierGroup, values['groupId'], 'groupId');
        if ((values['price'] as number) === 0) return;
        for (const c of productCurrencies(tx.db, values['groupId'] as string)) {
          if (c !== values['currency']) throw currencyMismatch();
        }
      },
    },
    {
      path: 'product-modifier-groups',
      entity: 'product_modifier_group',
      table: productModifierGroup,
      schema: productModifierGroupInputSchema,
      check: (tx, values) => {
        const p = findLive(tx.db, product, values['productId'] as string);
        if (!p) throw invalidReference('productId');
        requireLive(tx.db, modifierGroup, values['groupId'], 'groupId');
        for (const c of paidCurrencies(tx.db, values['groupId'] as string)) {
          if (c !== p.currency) throw currencyMismatch();
        }
      },
    },
    {
      path: 'combos',
      entity: 'combo',
      table: combo,
      schema: comboInputSchema,
      check: (tx, values, id) => {
        requireLive(tx.db, productFamily, values['familyId'], 'familyId');
        if (!id) return;
        // Les articles proposés doivent rester dans la devise de la formule
        for (const slot of listLiveBy(tx.db, comboSlot, comboSlot.comboId, id)) {
          for (const choice of listLiveBy(tx.db, comboChoice, comboChoice.slotId, slot.id)) {
            if (findLive(tx.db, product, choice.productId)?.currency !== values['currency']) {
              throw currencyMismatch();
            }
          }
        }
      },
      cascade: (tx, id) => {
        for (const slot of listLiveBy(tx.db, comboSlot, comboSlot.comboId, id)) {
          for (const c of listLiveBy(tx.db, comboChoice, comboChoice.slotId, slot.id)) {
            tx.softDelete(comboChoice, c.id);
          }
          tx.softDelete(comboSlot, slot.id);
        }
      },
    },
    {
      path: 'combo-slots',
      entity: 'combo_slot',
      table: comboSlot,
      schema: comboSlotInputSchema,
      check: (tx, values, id) => {
        requireLive(tx.db, combo, values['comboId'], 'comboId');
        const before = id ? findLive(tx.db, comboSlot, id) : undefined;
        if (before && before.comboId !== values['comboId']) throw invalidReference('comboId');
      },
      cascade: (tx, id) => {
        for (const c of listLiveBy(tx.db, comboChoice, comboChoice.slotId, id)) {
          tx.softDelete(comboChoice, c.id);
        }
      },
    },
    {
      path: 'combo-choices',
      entity: 'combo_choice',
      table: comboChoice,
      schema: comboChoiceInputSchema,
      check: (tx, values) => {
        const slot = findLive(tx.db, comboSlot, values['slotId'] as string);
        const parent = slot ? findLive(tx.db, combo, slot.comboId) : undefined;
        if (!slot || !parent) throw invalidReference('slotId');
        const p = findLive(tx.db, product, values['productId'] as string);
        if (!p) throw invalidReference('productId');
        const variantId = values['variantId'] as string | null;
        if (variantId !== null && findLive(tx.db, productVariant, variantId)?.productId !== p.id) {
          throw invalidReference('variantId');
        }
        if (p.currency !== parent.currency) throw currencyMismatch();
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
  // Lecture : tout utilisateur connecté (les serveurs en ont besoin pour vendre).
  // Le schéma partagé ne garde que les champs publics (pas de colonnes de sync).
  app.get('/api/catalog', { preHandler: auth.requireAuth }, async (): Promise<CatalogResponse> =>
    catalogResponseSchema.parse(listCatalog(db)),
  );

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
          cfg.entity === 'product'
            ? 'basePrice'
            : ['price_rule', 'product_variant', 'combo', 'modifier'].includes(cfg.entity)
              ? 'price'
              : cfg.entity === 'combo_choice'
                ? 'supplement'
                : null;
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

  // F7.6 — export Excel du catalogue
  app.get('/api/catalog/export', manage, async (request, reply) => {
    const file = await buildCatalogWorkbook(listCatalog(db));
    auth.audit(request, { action: 'catalog.export', entity: 'product' });
    return reply
      .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', 'attachment; filename="catalogue-restokasa.xlsx"')
      .send(file);
  });

  // F7.6 — import Excel : d'abord à blanc (aperçu), puis pour de vrai.
  // Tout ou rien : la moindre erreur dans le fichier et rien n'est enregistré.
  app.post(
    '/api/catalog/import',
    { ...manage, bodyLimit: 15 * 1024 * 1024 },
    async (
      request,
    ): Promise<{ applied: boolean; summary: ImportSummary | null; issues: ImportIssue[] }> => {
      const body = importBodySchema.parse(request.body);
      const parsed = await parseCatalogWorkbook(Buffer.from(body.file, 'base64'));
      if (parsed.issues.length > 0) return { applied: false, summary: null, issues: parsed.issues };
      try {
        const result = write(request, (tx) => {
          const applied = applyCatalogImport(tx, parsed);
          if (body.dryRun || applied.issues.length > 0) throw new DryRun(applied);
          tx.audit({
            action: 'catalog.import',
            entity: 'product',
            after: { ...applied.summary, approvedBy: approvedBy(request) },
          });
          return applied;
        });
        realtime.broadcast({ type: 'catalog.changed' });
        return { applied: true, ...result };
      } catch (err) {
        if (err instanceof DryRun) return { applied: false, ...err.result };
        throw err;
      }
    },
  );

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

/** Annule la transaction d'un import « à blanc » en gardant son résultat */
class DryRun extends Error {
  constructor(readonly result: { summary: ImportSummary; issues: ImportIssue[] }) {
    super('dry-run');
  }
}

const importBodySchema = z.object({
  /** Fichier .xlsx encodé en base64 */
  file: z.string().min(1).max(14_000_000),
  /** true = vérifier et compter sans rien enregistrer */
  dryRun: z.boolean().default(true),
});

function pick(row: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]]));
}
