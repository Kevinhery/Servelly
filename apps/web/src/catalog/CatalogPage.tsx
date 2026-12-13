import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import {
  FAMILY_ICONS,
  formatMoney,
  type CatalogResponse,
  type Family,
  type FamilyIcon,
  type Product,
} from '@restokasa/shared';
import { useCan } from '../auth/store';
import { useCatalog, useCatalogMutation, useStarterFamilies, type CatalogEntity } from './api';
import { CombosTab } from './CombosTab';
import { ListChecks } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { ExcelPanel } from './ExcelPanel';
import { FamilyIconView } from './familyIcons';
import { ModifierGroupsEditor } from './ProductExtras';
import { familyLabel, ProductForm } from './ProductForm';
import { Field, inputCls, primaryBtn, secondaryBtn, useErrorText } from './ui';
import { photoSrc } from '../gallery/gallery';

const TABS = ['products', 'availability', 'combos', 'families', 'settings', 'excel'] as const;
type Tab = (typeof TABS)[number];

/** Gestion du catalogue (E2 : F7.1, F7.4, F7.5, F7.7). */
export function CatalogPage() {
  const { t } = useTranslation();
  const can = useCan();
  const { data: catalog, isPending, isError } = useCatalog();
  const [params, setParams] = useSearchParams();
  // Sans droit de gestion (caisse, cuisine) : seulement l'onglet Disponibilité
  const tabs = TABS.filter((tab) => can('catalog.manage') || tab === 'availability');
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = requested && tabs.includes(requested) ? requested : (tabs[0] ?? 'availability');

  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left">
      <PageHeader title={t('catalog.title')} icon={ListChecks} />
      <div role="tablist" className="flex flex-wrap gap-2">
        {tabs.map((value) => (
          <button
            key={value}
            role="tab"
            type="button"
            aria-selected={tab === value}
            data-testid={`catalog-tab-${value}`}
            className="min-h-12 rounded-xl border-2 border-line px-5 text-base font-medium aria-selected:border-primary aria-selected:bg-primary aria-selected:text-on-primary"
            onClick={() => setParams({ tab: value }, { replace: true })}
          >
            {t(`catalog.tabs.${value}`)}
          </button>
        ))}
      </div>
      {isPending && <p className="text-base">{t('catalog.loading')}</p>}
      {isError && <p className="text-base text-danger-ink">{t('errors.internal')}</p>}
      {catalog && tab === 'products' && <ProductsTab catalog={catalog} />}
      {catalog && tab === 'availability' && <AvailabilityTab catalog={catalog} />}
      {catalog && tab === 'families' && <FamiliesTab catalog={catalog} />}
      {catalog && tab === 'settings' && <SettingsTab catalog={catalog} />}
      {catalog && tab === 'combos' && <CombosTab catalog={catalog} />}
      {catalog && tab === 'excel' && <ExcelPanel />}
    </div>
  );
}

function productColor(catalog: CatalogResponse, p: Product): string {
  return p.color ?? catalog.families.find((f) => f.id === p.familyId)?.color ?? '#5B6B70';
}

function ProductsTab({ catalog }: { catalog: CatalogResponse }) {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const products = catalog.products.filter(
    (p) => !query || p.name.toLowerCase().includes(query) || p.barcode === query,
  );

  return (
    <>
      <div className="flex flex-wrap gap-3">
        <input
          className={`${inputCls} max-w-sm`}
          placeholder={t('catalog.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setEditing('new')}
          data-testid="new-product"
        >
          + {t('catalog.newProduct')}
        </button>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2" data-testid="product-list">
        {products.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              data-testid={`product-row-${p.name}`}
              data-available={p.available}
              className="flex min-h-16 w-full items-center gap-3 rounded-xl bg-surface px-3 py-2 text-left shadow-sm"
              onClick={() => setEditing(p)}
            >
              {p.photo ? (
                <img src={photoSrc(p.photo)} alt="" className="h-12 w-12 rounded-lg object-cover" />
              ) : (
                <span
                  className="h-12 w-12 rounded-lg"
                  style={{ backgroundColor: productColor(catalog, p) }}
                />
              )}
              <span className="flex flex-1 flex-col">
                <span className="text-base font-semibold">{p.name}</span>
                <span className="text-sm opacity-70">{familyLabel(catalog, p.familyId)}</span>
              </span>
              {!p.available && (
                <span className="rounded-lg bg-danger px-2 py-1 text-sm font-semibold text-white">
                  {t('catalog.outOfStock')}
                </span>
              )}
              <span className="text-base font-semibold">
                {formatMoney(p.basePrice, p.currency, i18n.language)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {editing && (
        <ProductForm
          catalog={catalog}
          product={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

/** F7.7 — un toucher met l'article en rupture (ou le remet en vente) sur tous les postes. */
function AvailabilityTab({ catalog }: { catalog: CatalogResponse }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { availability } = useCatalogMutation();
  const [error, setError] = useState<string | null>(null);
  const leafFamilies = catalog.families.filter((f) =>
    catalog.products.some((p) => p.familyId === f.id),
  );

  return (
    <div className="flex flex-col gap-6">
      <p className="text-base opacity-80">{t('catalog.availabilityHelp')}</p>
      {error && (
        <p role="alert" className="text-base text-danger-ink">
          {error}
        </p>
      )}
      {leafFamilies.map((family) => (
        <section key={family.id}>
          <h3 className="mb-2 text-lg font-semibold">{familyLabel(catalog, family.id)}</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {catalog.products
              .filter((p) => p.familyId === family.id)
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={!p.available}
                  data-testid={`availability-${p.name}`}
                  data-available={p.available}
                  className={`flex min-h-24 flex-col items-center justify-center rounded-2xl p-3 text-base font-semibold text-white shadow active:scale-95 ${
                    p.available ? '' : 'opacity-60 line-through grayscale'
                  }`}
                  style={{ backgroundColor: productColor(catalog, p) }}
                  onClick={async () => {
                    setError(null);
                    try {
                      await availability.mutateAsync({ id: p.id, available: !p.available });
                    } catch (err) {
                      setError(errorText(err));
                    }
                  }}
                >
                  <span>{p.name}</span>
                  {!p.available && (
                    <span className="text-sm no-underline">{t('catalog.outOfStock')}</span>
                  )}
                </button>
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function FamiliesTab({ catalog }: { catalog: CatalogResponse }) {
  const { t } = useTranslation();
  const tops = catalog.families.filter((f) => !f.parentId);
  return (
    <div className="flex flex-col gap-4">
      <StarterFamilies />
      <SimpleEditor
        catalog={catalog}
        entity="families"
        title={t('catalog.families')}
        rows={tops.flatMap((f) => [f, ...catalog.families.filter((c) => c.parentId === f.id)])}
        label={(f) => familyLabel(catalog, f.id)}
        swatch={(f) => f.color}
        fields={[
          { key: 'name', label: t('catalog.name'), type: 'text' },
          {
            key: 'parentId',
            label: t('catalog.parentFamily'),
            type: 'select',
            options: [
              { value: '', label: t('catalog.none') },
              ...tops.map((f) => ({ value: f.id, label: f.name })),
            ],
          },
          { key: 'color', label: t('catalog.buttonColor'), type: 'color' },
          {
            key: 'icon',
            label: t('catalog.icon'),
            type: 'select',
            options: [
              { value: '', label: t('catalog.none') },
              ...FAMILY_ICONS.map((k) => ({ value: k, label: t(`icons.${k}`) })),
            ],
          },
        ]}
        toBody={(v) => ({
          name: v['name'],
          parentId: v['parentId'] || null,
          color: v['color'] || '#0F3D4C',
          icon: v['icon'] || null,
        })}
        rowExtra={(f) => <FamilyIconPicker family={f} />}
      />
    </div>
  );
}

/**
 * Lot D — familles prêtes à l'emploi (Boissons › Bières, Cuisine › Grillades…).
 * N'ajoute que celles qui manquent ; rien n'est renommé ni supprimé.
 */
function StarterFamilies() {
  const { t } = useTranslation();
  const add = useStarterFamilies();
  const added = add.data?.added;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3">
      <p className="min-w-0 flex-1 text-sm text-muted">{t('catalog.starter.hint')}</p>
      <div className="flex flex-col items-end gap-1">
        <button
          type="button"
          className={secondaryBtn}
          disabled={add.isPending}
          onClick={() => add.mutate()}
          data-testid="catalog-starter-families"
        >
          {t('catalog.starter.add')}
        </button>
        {added !== undefined && (
          <span
            className="text-xs font-semibold text-success-ink"
            role="status"
            data-testid="catalog-starter-result"
          >
            {added > 0 ? t('catalog.starter.added', { count: added }) : t('catalog.starter.none')}
          </span>
        )}
      </div>
    </div>
  );
}

function SettingsTab({ catalog }: { catalog: CatalogResponse }) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <SimpleEditor
        catalog={catalog}
        entity="zones"
        title={t('catalog.zones')}
        rows={catalog.zones}
        label={(z) => z.name}
        swatch={(z) => z.color}
        fields={[
          { key: 'name', label: t('catalog.name'), type: 'text' },
          { key: 'color', label: t('catalog.color'), type: 'color' },
        ]}
        toBody={(v) => ({ name: v['name'], color: v['color'] || null })}
      />
      <SimpleEditor
        catalog={catalog}
        entity="tax-rates"
        title={t('catalog.taxRates')}
        rows={catalog.taxRates}
        label={(r) => `${r.label} (${r.rateBp / 100} %)`}
        fields={[
          { key: 'label', label: t('catalog.name'), type: 'text' },
          { key: 'rateBp', label: t('catalog.ratePercent'), type: 'text' },
        ]}
        // « 16 » ou « 16,5 » % → points de base entiers (1 600, 1 650)
        toBody={(v) => {
          const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(v['rateBp']?.trim() ?? '');
          const rateBp = match
            ? Number(match[1]) * 100 + Number((match[2] ?? '0').padEnd(2, '0'))
            : -1;
          return { label: v['label'], rateBp };
        }}
      />
      <SimpleEditor
        catalog={catalog}
        entity="prep-stations"
        title={t('catalog.prepStations')}
        rows={catalog.prepStations}
        label={(s) =>
          t('catalog.prepStationLine', { name: s.name, warn: s.warnMinutes, late: s.lateMinutes })
        }
        fields={[
          { key: 'name', label: t('catalog.name'), type: 'text' },
          { key: 'warnMinutes', label: t('catalog.warnMinutes'), type: 'text' },
          { key: 'lateMinutes', label: t('catalog.lateMinutes'), type: 'text' },
          // E5 — imprimante des bons de ce poste (vide : écran cuisine seulement)
          { key: 'printer', label: t('catalog.printer'), type: 'text' },
        ]}
        toBody={(v) => ({
          name: v['name'],
          warnMinutes: Number(v['warnMinutes'] || 10),
          lateMinutes: Number(v['lateMinutes'] || 20),
          printer: v['printer']?.trim() || null,
        })}
      />
      <ModifierGroupsEditor catalog={catalog} />
    </div>
  );
}

interface FieldDef {
  key: string;
  label: string;
  type: 'text' | 'color' | 'select';
  options?: { value: string; label: string }[];
}

/** Liste + petit formulaire d'ajout pour les éléments simples du catalogue. */
function SimpleEditor<R extends { id: string }>({
  entity,
  title,
  rows,
  label,
  swatch,
  fields,
  toBody,
  rowExtra,
}: {
  catalog: CatalogResponse;
  entity: CatalogEntity;
  title: string;
  rows: R[];
  label: (row: R) => string;
  swatch?: (row: R) => string | null;
  fields: FieldDef[];
  toBody: (values: Record<string, string>) => Record<string, unknown>;
  /** Réglage rapide sur une ligne existante (ex. icône d'une catégorie) */
  rowExtra?: (row: R) => ReactNode;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { save, remove } = useCatalogMutation();
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const result = await save.mutateAsync({ entity, body: toBody(values) });
      if (result) setValues({});
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <section
      className="flex flex-col gap-3 rounded-2xl bg-surface p-4 shadow-sm"
      data-testid={`editor-${entity}`}
    >
      <h3 className="text-lg font-semibold">{title}</h3>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-base">
              {swatch && (
                <span
                  className="inline-block h-5 w-5 rounded"
                  style={{ backgroundColor: swatch(row) ?? 'transparent' }}
                  aria-hidden
                />
              )}
              {label(row)}
            </span>
            {rowExtra?.(row)}
            <button
              type="button"
              className={secondaryBtn}
              onClick={async () => {
                setError(null);
                try {
                  await remove.mutateAsync({ entity, id: row.id });
                } catch (err) {
                  setError(errorText(err));
                }
              }}
            >
              {t('catalog.delete')}
            </button>
          </li>
        ))}
      </ul>
      <form className="flex flex-col gap-2 border-t border-line pt-3" onSubmit={add}>
        {fields.map((f) => (
          <Field key={f.key} label={f.label}>
            {f.type === 'select' ? (
              <select
                className={inputCls}
                value={values[f.key] ?? ''}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
              >
                {f.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type={f.type}
                className={f.type === 'color' ? 'h-12 w-16 rounded-lg' : inputCls}
                required={f.type === 'text' && f.key === fields[0]?.key}
                value={values[f.key] ?? (f.type === 'color' ? '#0F3D4C' : '')}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
              />
            )}
          </Field>
        ))}
        {error && (
          <p role="alert" className="text-base text-danger-ink">
            {error}
          </p>
        )}
        <button type="submit" className={primaryBtn} disabled={save.isPending}>
          + {t('catalog.add')}
        </button>
      </form>
    </section>
  );
}

/** F16.6 — icône d'une catégorie existante, modifiable sur place. */
function FamilyIconPicker({ family }: { family: Family }) {
  const { t } = useTranslation();
  const { save } = useCatalogMutation();
  return (
    <span className="flex items-center gap-2">
      <FamilyIconView icon={family.icon} name={family.name} size={22} />
      <select
        className="min-h-12 rounded-xl border border-line bg-surface px-2 text-base"
        aria-label={t('catalog.iconOf', { name: family.name })}
        value={family.icon ?? ''}
        data-testid={`family-icon-${family.name}`}
        onChange={(e) =>
          save.mutate({
            entity: 'families',
            id: family.id,
            body: {
              name: family.name,
              parentId: family.parentId,
              color: family.color,
              icon: (e.target.value || null) as FamilyIcon | null,
              sortOrder: family.sortOrder,
            },
          })
        }
      >
        <option value="">{t('catalog.none')}</option>
        {FAMILY_ICONS.map((k) => (
          <option key={k} value={k}>
            {t(`icons.${k}`)}
          </option>
        ))}
      </select>
    </span>
  );
}
