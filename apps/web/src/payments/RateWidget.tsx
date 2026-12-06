import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { useCan } from '../auth/store';
import { useCurrentRate, useRateHistory, useSetRate } from './api';
import { formatRate } from './format';

/**
 * F3.2 — taux du jour sur l'accueil : rappel s'il n'a pas été saisi
 * aujourd'hui (le dernier taux reste valable, règle validée), saisie par le gérant.
 */
export function RateWidget() {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const { data } = useCurrentRate();
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const rate = data.rate;
  return (
    <div
      className={`flex flex-wrap items-center gap-3 rounded-2xl p-4 text-left text-lg ${
        data.isToday
          ? 'bg-emerald-50 dark:bg-emerald-950'
          : 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'
      }`}
      data-testid="rate-widget"
      role={data.isToday ? undefined : 'alert'}
    >
      <span className="flex-1">
        {rate
          ? t('rate.current', { rate: formatRate(rate.rateScaled, i18n.language) })
          : t('rate.none')}
        {!data.isToday && <strong className="ml-2">{t('rate.notToday')}</strong>}
      </span>
      {can('exchange_rate.set') && (
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setOpen(true)}
          data-testid="rate-set"
        >
          {t('rate.set')}
        </button>
      )}
      {open && <RateDialog onClose={() => setOpen(false)} />}
    </div>
  );
}

function RateDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const setRate = useSetRate();
  const { data: history = [] } = useRateHistory(true);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const valid = /^\d{1,7}([.,]\d{1,4})?$/.test(value.trim()) && Number(value.replace(',', '.')) > 0;
  return (
    <Modal title={t('rate.set')} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          setRate.mutate(value.trim(), {
            onSuccess: (r) => r && onClose(),
            onError: (err) => setError(errorText(err)),
          });
        }}
      >
        <label className="flex items-center gap-3 text-xl">
          1 $ =
          <input
            className={`${inputCls} w-40 text-2xl`}
            inputMode="decimal"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            data-testid="rate-input"
          />
          FC
        </label>
        {error && (
          <p role="alert" className="text-lg text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex gap-3">
          <button
            type="submit"
            className={primaryBtn}
            disabled={!valid || setRate.isPending}
            data-testid="rate-save"
          >
            {t('rate.save')}
          </button>
          <button type="button" className={secondaryBtn} onClick={onClose}>
            {t('approval.cancel')}
          </button>
        </div>
        <h4 className="text-lg font-semibold">{t('rate.history')}</h4>
        <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto" data-testid="rate-history">
          {history.map((r) => (
            <li key={r.id} className="flex justify-between border-b border-line py-1">
              <span>
                {new Date(r.validFrom).getTime() === 0
                  ? t('rate.initial')
                  : new Date(r.validFrom).toLocaleString(i18n.language)}
              </span>
              <span>
                {formatRate(r.rateScaled, i18n.language)} FC · {r.enteredByName}
              </span>
            </li>
          ))}
        </ul>
      </form>
    </Modal>
  );
}

/** Taux du jour en résumé dans la barre du haut ; ambre s'il n'est pas à jour. */
export function RateChip() {
  const { t, i18n } = useTranslation();
  const { data } = useCurrentRate();
  if (!data?.rate) return null;
  return (
    <span
      className={`rounded-full px-3 py-1 text-sm font-bold ${
        data.isToday ? 'bg-sunken text-ink' : 'bg-accent text-on-accent'
      }`}
      title={data.isToday ? undefined : t('rate.notToday')}
      data-testid="rate-chip"
    >
      {t('rate.chip', { rate: formatRate(data.rate.rateScaled, i18n.language) })}
    </span>
  );
}
