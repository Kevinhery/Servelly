import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatMoney, parseMoneyInput, type CatalogResponse, type Combo } from '@restokasa/shared';
import { useCatalogMutation } from './api';
import { familyLabel } from './ProductForm';
import { dangerBtn, Field, inputCls, primaryBtn, secondaryBtn, useErrorText } from './ui';

/** Petit utilitaire : exécute une mutation et affiche l'erreur éventuelle. */
function useRunner() {
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(errorText(err));
      return null;
    }
  };
  return { error, setError, run };
}

/** F7.3 — formules : prix fixe, étapes (« Plat », « Boisson »), choix avec supplément. */
export function CombosTab({ catalog }: { catalog: CatalogResponse }) {
  const { t, i18n } = useTranslation();
  const { save } = useCatalogMutation();
  const { error, setError, run } = useRunner();
  const [form, setForm] = useState({
    name: '',
    familyId: catalog.families.find((f) => f.parentId)?.id ?? '',
    price: '',
    currency: 'CDF' as 'CDF' | 'USD',
  });

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const price = parseMoneyInput(form.price, form.currency);
    if (price === null) return setError(t('catalog.invalidPrice'));
    const result = await run(() =>
      save.mutateAsync({
        entity: 'combos',
        body: { name: form.name, familyId: form.familyId, price, currency: form.currency },
      }),
    );
    if (result) setForm({ ...form, name: '', price: '' });
  };

  return (
    <div className="flex flex-col gap-6">
      <p className="text-lg opacity-80">{t('combo.help')}</p>
      {catalog.combos.map((c) => (
        <ComboCard key={c.id} catalog={catalog} combo={c} locale={i18n.language} />
      ))}
      <form
        className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-4 dark:bg-stone-800"
        onSubmit={add}
        data-testid="combo-new"
      >
        <Field label={t('combo.name')}>
          <input
            className={inputCls}
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            data-testid="combo-name"
          />
        </Field>
        <Field label={t('catalog.family')}>
          <select
            className={inputCls}
            value={form.familyId}
            onChange={(e) => setForm({ ...form, familyId: e.target.value })}
          >
            {catalog.families.map((f) => (
              <option key={f.id} value={f.id}>
                {familyLabel(catalog, f.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('combo.price')}>
          <div className="flex gap-2">
            <input
              className={inputCls}
              inputMode="decimal"
              required
              value={form.price}
              onChange={(e) => setForm({ ...form, price: e.target.value })}
              data-testid="combo-price"
            />
            <select
              className={`${inputCls} w-24`}
              aria-label={t('catalog.currency')}
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value as 'CDF' | 'USD' })}
            >
              <option value="CDF">CDF</option>
              <option value="USD">USD</option>
            </select>
          </div>
        </Field>
        <div className="flex items-end">
          <button
            type="submit"
            className={primaryBtn}
            disabled={save.isPending}
            data-testid="combo-add"
          >
            + {t('combo.add')}
          </button>
        </div>
        {error && (
          <p role="alert" className="text-lg text-red-700 sm:col-span-4 dark:text-red-400">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}

function ComboCard({
  catalog,
  combo,
  locale,
}: {
  catalog: CatalogResponse;
  combo: Combo;
  locale: string;
}) {
  const { t } = useTranslation();
  const { save, remove } = useCatalogMutation();
  const { error, setError, run } = useRunner();
  const slots = catalog.comboSlots.filter((s) => s.comboId === combo.id);
  // Seuls les articles dans la devise de la formule peuvent être proposés
  const products = catalog.products.filter((p) => p.currency === combo.currency);
  const [slotForm, setSlotForm] = useState({ name: '', min: '1', max: '1' });
  const [choice, setChoice] = useState<Record<string, { productId: string; supplement: string }>>(
    {},
  );

  return (
    <section
      className="flex flex-col gap-3 rounded-2xl bg-white p-4 text-left shadow-sm dark:bg-stone-800"
      data-testid={`combo-${combo.name}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xl font-semibold">
          {combo.name} · {formatMoney(combo.price, combo.currency, locale)}
          <span className="ml-2 text-sm font-normal opacity-70">
            {familyLabel(catalog, combo.familyId)}
          </span>
        </h3>
        <button
          type="button"
          className={dangerBtn}
          onClick={() => {
            if (window.confirm(t('catalog.confirmDelete', { name: combo.name }))) {
              void run(() => remove.mutateAsync({ entity: 'combos', id: combo.id }));
            }
          }}
        >
          {t('catalog.delete')}
        </button>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {slots.map((slot) => {
          const draft = choice[slot.id] ?? { productId: '', supplement: '' };
          const choices = catalog.comboChoices.filter((ch) => ch.slotId === slot.id);
          return (
            <div
              key={slot.id}
              className="flex flex-col gap-2 rounded-xl border border-stone-300 p-3 dark:border-stone-600"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="text-lg">
                  {slot.name}{' '}
                  <span className="text-sm font-normal opacity-70">
                    {t('catalog.selectRange', { min: slot.minSelect, max: slot.maxSelect })}
                  </span>
                </strong>
                <button
                  type="button"
                  className={secondaryBtn}
                  onClick={() =>
                    run(() => remove.mutateAsync({ entity: 'combo-slots', id: slot.id }))
                  }
                >
                  {t('catalog.delete')}
                </button>
              </div>
              <ul className="flex flex-col gap-1">
                {choices.map((ch) => (
                  <li key={ch.id} className="flex items-center justify-between gap-2 text-lg">
                    <span>
                      {catalog.products.find((p) => p.id === ch.productId)?.name ?? '?'}
                      {ch.supplement > 0 && (
                        <strong> +{formatMoney(ch.supplement, combo.currency, locale)}</strong>
                      )}
                    </span>
                    <button
                      type="button"
                      className="min-h-12 min-w-12 rounded-lg border border-stone-400"
                      aria-label={t('catalog.delete')}
                      onClick={() =>
                        run(() => remove.mutateAsync({ entity: 'combo-choices', id: ch.id }))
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
                  const supplement = draft.supplement
                    ? parseMoneyInput(draft.supplement, combo.currency)
                    : 0;
                  if (supplement === null) return setError(t('catalog.invalidPrice'));
                  const result = await run(() =>
                    save.mutateAsync({
                      entity: 'combo-choices',
                      body: {
                        slotId: slot.id,
                        productId: draft.productId,
                        supplement,
                        sortOrder: choices.length,
                      },
                    }),
                  );
                  if (result)
                    setChoice({ ...choice, [slot.id]: { productId: '', supplement: '' } });
                }}
              >
                <select
                  className={`${inputCls} flex-1`}
                  required
                  aria-label={t('combo.product')}
                  value={draft.productId}
                  onChange={(e) =>
                    setChoice({ ...choice, [slot.id]: { ...draft, productId: e.target.value } })
                  }
                >
                  <option value="">{t('combo.chooseProduct')}</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <input
                  className={`${inputCls} w-32`}
                  inputMode="decimal"
                  placeholder={t('combo.supplement')}
                  aria-label={t('combo.supplement')}
                  value={draft.supplement}
                  onChange={(e) =>
                    setChoice({ ...choice, [slot.id]: { ...draft, supplement: e.target.value } })
                  }
                />
                <button type="submit" className={primaryBtn}>
                  +
                </button>
              </form>
            </div>
          );
        })}
      </div>
      <form
        className="flex flex-wrap items-end gap-2 border-t border-stone-200 pt-3 dark:border-stone-700"
        onSubmit={async (e) => {
          e.preventDefault();
          const result = await run(() =>
            save.mutateAsync({
              entity: 'combo-slots',
              body: {
                comboId: combo.id,
                name: slotForm.name,
                minSelect: Number(slotForm.min || 0),
                maxSelect: Number(slotForm.max || 1),
                sortOrder: slots.length,
              },
            }),
          );
          if (result) setSlotForm({ name: '', min: '1', max: '1' });
        }}
      >
        <Field label={t('combo.slotName')}>
          <input
            className={inputCls}
            required
            placeholder={t('combo.slotHint')}
            value={slotForm.name}
            onChange={(e) => setSlotForm({ ...slotForm, name: e.target.value })}
          />
        </Field>
        <Field label={t('catalog.minSelect')}>
          <input
            className={`${inputCls} w-24`}
            inputMode="numeric"
            value={slotForm.min}
            onChange={(e) => setSlotForm({ ...slotForm, min: e.target.value })}
          />
        </Field>
        <Field label={t('catalog.maxSelect')}>
          <input
            className={`${inputCls} w-24`}
            inputMode="numeric"
            value={slotForm.max}
            onChange={(e) => setSlotForm({ ...slotForm, max: e.target.value })}
          />
        </Field>
        <button type="submit" className={secondaryBtn}>
          + {t('combo.addSlot')}
        </button>
      </form>
      {error && (
        <p role="alert" className="text-lg text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}
