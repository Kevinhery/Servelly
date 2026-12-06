import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatMoney,
  parseMoneyInput,
  type CatalogResponse,
  type Product,
} from '@restokasa/shared';
import { useCatalogMutation } from './api';
import { Field, inputCls, primaryBtn, secondaryBtn, useErrorText } from './ui';

const sectionCls = 'mt-8 border-t border-stone-300 pt-6 dark:border-stone-700';
const rowCls =
  'flex flex-wrap items-center justify-between gap-2 rounded-xl bg-stone-200 px-4 py-2 dark:bg-stone-800';

/** F7.2 — variantes (verre / bouteille, taille) : chacune a son prix complet. */
export function Variants({
  catalog,
  product,
  locale,
}: {
  catalog: CatalogResponse;
  product: Product;
  locale: string;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { save, remove } = useCatalogMutation();
  const variants = catalog.variants.filter((v) => v.productId === product.id);
  const [form, setForm] = useState({ name: '', price: '' });
  const [error, setError] = useState<string | null>(null);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const price = parseMoneyInput(form.price, product.currency);
    if (price === null) return setError(t('catalog.invalidPrice'));
    try {
      const result = await save.mutateAsync({
        entity: 'variants',
        body: { productId: product.id, name: form.name, price, sortOrder: variants.length },
      });
      if (result) setForm({ name: '', price: '' });
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <section className={sectionCls}>
      <h4 className="mb-1 text-xl font-semibold">{t('catalog.variants')}</h4>
      <p className="mb-4 text-base opacity-70">{t('catalog.variantsHelp')}</p>
      <ul className="mb-4 flex flex-col gap-2" data-testid="variants">
        {variants.map((v) => (
          <li key={v.id} className={rowCls}>
            <span className="text-lg">
              {v.name} → <strong>{formatMoney(v.price, product.currency, locale)}</strong>
            </span>
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => remove.mutate({ entity: 'variants', id: v.id })}
            >
              {t('catalog.delete')}
            </button>
          </li>
        ))}
        {variants.length === 0 && <li className="opacity-60">{t('catalog.noVariant')}</li>}
      </ul>
      <form className="grid gap-3 sm:grid-cols-3" onSubmit={add}>
        <Field label={t('catalog.variantName')}>
          <input
            className={inputCls}
            required
            maxLength={80}
            placeholder={t('catalog.variantHint')}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            data-testid="variant-name"
          />
        </Field>
        <Field label={`${t('catalog.priceTtc')} (${product.currency})`}>
          <input
            className={inputCls}
            inputMode="decimal"
            required
            value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })}
            data-testid="variant-price"
          />
        </Field>
        <div className="flex items-end">
          <button
            type="submit"
            className={primaryBtn}
            disabled={save.isPending}
            data-testid="variant-add"
          >
            + {t('catalog.addVariant')}
          </button>
        </div>
        {error && (
          <p role="alert" className="text-lg text-red-700 sm:col-span-3 dark:text-red-400">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}

/** F7.2 — groupes de suppléments proposés pour ce produit (un toucher pour ajouter / retirer). */
export function ModifierLinks({
  catalog,
  product,
}: {
  catalog: CatalogResponse;
  product: Product;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { save, remove } = useCatalogMutation();
  const [error, setError] = useState<string | null>(null);
  const links = catalog.productModifierGroups.filter((l) => l.productId === product.id);

  if (catalog.modifierGroups.length === 0) return null;
  return (
    <section className={sectionCls}>
      <h4 className="mb-1 text-xl font-semibold">{t('catalog.modifiers')}</h4>
      <p className="mb-4 text-base opacity-70">{t('catalog.modifiersHelp')}</p>
      <div className="flex flex-wrap gap-2">
        {catalog.modifierGroups.map((g) => {
          const link = links.find((l) => l.groupId === g.id);
          return (
            <button
              key={g.id}
              type="button"
              aria-pressed={Boolean(link)}
              data-testid={`modifier-link-${g.name}`}
              className="min-h-12 rounded-xl border-2 border-stone-400 px-4 text-lg aria-pressed:border-orange-700 aria-pressed:bg-orange-700 aria-pressed:text-white"
              onClick={async () => {
                setError(null);
                try {
                  if (link)
                    await remove.mutateAsync({ entity: 'product-modifier-groups', id: link.id });
                  else {
                    await save.mutateAsync({
                      entity: 'product-modifier-groups',
                      body: { productId: product.id, groupId: g.id, sortOrder: links.length },
                    });
                  }
                } catch (err) {
                  setError(errorText(err));
                }
              }}
            >
              {g.name}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-lg text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}

/** Réglages : groupes de suppléments et leurs choix (gratuits ou payants). */
export function ModifierGroupsEditor({ catalog }: { catalog: CatalogResponse }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const { save, remove } = useCatalogMutation();
  const [group, setGroup] = useState({ name: '', min: '0', max: '' });
  const [choice, setChoice] = useState<
    Record<string, { name: string; price: string; currency: 'CDF' | 'USD' }>
  >({});
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(errorText(err));
      return null;
    }
  };

  const addGroup = async (e: FormEvent) => {
    e.preventDefault();
    const result = await run(() =>
      save.mutateAsync({
        entity: 'modifier-groups',
        body: {
          name: group.name,
          minSelect: Number(group.min || 0),
          maxSelect: group.max ? Number(group.max) : null,
        },
      }),
    );
    if (result) setGroup({ name: '', min: '0', max: '' });
  };

  return (
    <section
      className="flex flex-col gap-4 rounded-2xl bg-white p-4 shadow-sm lg:col-span-3 dark:bg-stone-800"
      data-testid="editor-modifier-groups"
    >
      <h3 className="text-xl font-semibold">{t('catalog.modifierGroups')}</h3>
      {error && (
        <p role="alert" className="text-base text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {catalog.modifierGroups.map((g) => {
          const draft = choice[g.id] ?? { name: '', price: '', currency: 'CDF' as const };
          const setDraft = (patch: Partial<typeof draft>) =>
            setChoice({ ...choice, [g.id]: { ...draft, ...patch } });
          return (
            <div
              key={g.id}
              className="flex flex-col gap-2 rounded-xl border border-stone-300 p-3 dark:border-stone-600"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="text-lg">
                  {g.name}{' '}
                  <span className="text-sm font-normal opacity-70">
                    {t('catalog.selectRange', { min: g.minSelect, max: g.maxSelect ?? '∞' })}
                  </span>
                </strong>
                <button
                  type="button"
                  className={secondaryBtn}
                  onClick={() =>
                    run(() => remove.mutateAsync({ entity: 'modifier-groups', id: g.id }))
                  }
                >
                  {t('catalog.delete')}
                </button>
              </div>
              <ul className="flex flex-col gap-1">
                {catalog.modifiers
                  .filter((m) => m.groupId === g.id)
                  .map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-2 text-lg">
                      <span>
                        {m.name} ·{' '}
                        {m.price === 0
                          ? t('catalog.free')
                          : formatMoney(m.price, m.currency, i18n.language)}
                      </span>
                      <button
                        type="button"
                        className="min-h-12 min-w-12 rounded-lg border border-stone-400"
                        aria-label={t('catalog.delete')}
                        onClick={() =>
                          run(() => remove.mutateAsync({ entity: 'modifiers', id: m.id }))
                        }
                      >
                        ✕
                      </button>
                    </li>
                  ))}
              </ul>
              <form
                className="flex flex-wrap gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const price = draft.price ? parseMoneyInput(draft.price, draft.currency) : 0;
                  if (price === null) return setError(t('catalog.invalidPrice'));
                  const result = await run(() =>
                    save.mutateAsync({
                      entity: 'modifiers',
                      body: { groupId: g.id, name: draft.name, price, currency: draft.currency },
                    }),
                  );
                  if (result) setDraft({ name: '', price: '' });
                }}
              >
                <input
                  className={`${inputCls} flex-1`}
                  required
                  placeholder={t('catalog.choiceName')}
                  value={draft.name}
                  onChange={(e) => setDraft({ name: e.target.value })}
                />
                <input
                  className={`${inputCls} w-28`}
                  inputMode="decimal"
                  placeholder={t('catalog.free')}
                  value={draft.price}
                  onChange={(e) => setDraft({ price: e.target.value })}
                />
                <select
                  className={`${inputCls} w-24`}
                  value={draft.currency}
                  aria-label={t('catalog.currency')}
                  onChange={(e) => setDraft({ currency: e.target.value as 'CDF' | 'USD' })}
                >
                  <option value="CDF">CDF</option>
                  <option value="USD">USD</option>
                </select>
                <button type="submit" className={primaryBtn}>
                  +
                </button>
              </form>
            </div>
          );
        })}
      </div>
      <form
        className="grid gap-2 border-t border-stone-200 pt-3 sm:grid-cols-4 dark:border-stone-700"
        onSubmit={addGroup}
      >
        <Field label={t('catalog.groupName')}>
          <input
            className={inputCls}
            required
            value={group.name}
            onChange={(e) => setGroup({ ...group, name: e.target.value })}
          />
        </Field>
        <Field label={t('catalog.minSelect')}>
          <input
            className={inputCls}
            inputMode="numeric"
            value={group.min}
            onChange={(e) => setGroup({ ...group, min: e.target.value })}
          />
        </Field>
        <Field label={t('catalog.maxSelect')}>
          <input
            className={inputCls}
            inputMode="numeric"
            placeholder="∞"
            value={group.max}
            onChange={(e) => setGroup({ ...group, max: e.target.value })}
          />
        </Field>
        <div className="flex items-end">
          <button type="submit" className={primaryBtn} disabled={save.isPending}>
            + {t('catalog.addGroup')}
          </button>
        </div>
      </form>
    </section>
  );
}
