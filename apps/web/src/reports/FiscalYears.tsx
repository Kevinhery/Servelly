/**
 * E12 (F14.1, règle 8) — exercices : année civile, rapport annuel (ventes par
 * mois, TVA, paiements). La clôture fige et scelle le rapport ; rien n'est
 * supprimé et les années passées restent consultables ici.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fiscalYearDetailSchema, fiscalYearListSchema, formatMoney } from '@restokasa/shared';
import { api } from '../api';
import { useCan } from '../auth/store';
import { cardCls, inputCls, primaryBtn, useErrorText } from '../catalog/ui';
import { formatTotals } from '../sales/OrderScreen';

const thCls = 'px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted';
const tdCls = 'px-2 py-2 align-top';

export function FiscalYears() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const can = useCan();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['fiscal-years'],
    queryFn: async () => fiscalYearListSchema.parse(await api('/api/fiscal-years')),
  });
  const [chosen, setChosen] = useState<number | null>(null);
  const year =
    chosen ??
    list.data?.find((y) => y.year < new Date().getFullYear())?.year ??
    list.data?.[0]?.year ??
    null;
  const detail = useQuery({
    queryKey: ['fiscal-years', year],
    queryFn: async () => fiscalYearDetailSchema.parse(await api(`/api/fiscal-years/${year}`)),
    enabled: year !== null,
  });
  const [confirm, setConfirm] = useState(false);
  const close = useMutation({
    mutationFn: () => api(`/api/fiscal-years/${year}/close`, { method: 'POST', body: {} }),
    onSuccess: async () => {
      setConfirm(false);
      await qc.invalidateQueries({ queryKey: ['fiscal-years'] });
    },
  });

  const month = (m: number) => new Date(2000, m - 1, 1).toLocaleString(locale, { month: 'long' });
  const view = detail.data?.view;
  const report = detail.data?.report;

  return (
    <div className="flex flex-col gap-4" data-testid="fiscal-years">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t('fiscal.year')}
          <select
            className={inputCls}
            value={year ?? ''}
            onChange={(e) => setChosen(Number(e.target.value))}
            data-testid="fiscal-year-select"
          >
            {(list.data ?? []).map((y) => (
              <option key={y.year} value={y.year}>
                {y.year} — {t(y.closed ? 'fiscal.closed' : 'fiscal.open')}
              </option>
            ))}
          </select>
        </label>
      </div>
      {view && (
        <p className="text-sm" data-testid="fiscal-status">
          {view.closed
            ? t('fiscal.closedOn', {
                date: new Date(view.closedAt ?? '').toLocaleDateString(locale),
                name: view.closedBy ?? '—',
              })
            : view.blocker
              ? t(`fiscal.blockers.${view.blocker}`)
              : t('fiscal.ready')}
        </p>
      )}
      {view?.closed && view.hash && (
        <p className="break-all font-mono text-xs text-muted">
          {t('fiscal.seal')} : {view.hash}
        </p>
      )}
      {view?.canClose &&
        can('fiscal_year.close') &&
        (confirm ? (
          <div className={`${cardCls} flex flex-col gap-2 p-4`}>
            <p className="text-sm">{t('fiscal.confirm', { year })}</p>
            <div className="flex gap-2">
              <button
                type="button"
                className={`${primaryBtn} min-h-12`}
                onClick={() => close.mutate()}
                disabled={close.isPending}
                data-testid="fiscal-close-confirm"
              >
                {t('fiscal.close', { year })}
              </button>
              <button
                type="button"
                className="min-h-10 px-3 text-sm"
                onClick={() => setConfirm(false)}
              >
                {t('catalog.close')}
              </button>
            </div>
            {close.isError && <p className="text-sm text-danger-ink">{errorText(close.error)}</p>}
          </div>
        ) : (
          <div>
            <button
              type="button"
              className={primaryBtn}
              onClick={() => setConfirm(true)}
              data-testid="fiscal-close"
            >
              {t('fiscal.close', { year })}
            </button>
          </div>
        ))}
      {report && (
        <>
          <section className={`${cardCls} overflow-x-auto p-4`}>
            <h3 className="mb-2 text-base font-bold">
              {t('fiscal.summary', { year: report.year })}
              {report.zCount > 0 &&
                ` · ${t('fiscal.zRange', { from: report.zFirst, to: report.zLast, count: report.zCount })}`}
            </h3>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={thCls}>{t('fiscal.month')}</th>
                  <th className={`${thCls} text-right`}>{t('fiscal.tickets')}</th>
                  <th className={`${thCls} text-right`}>{t('fiscal.revenue')}</th>
                  <th className={`${thCls} text-right`}>{t('fiscal.revenueCdf')}</th>
                </tr>
              </thead>
              <tbody>
                {report.months.map((m) => (
                  <tr key={m.month} className="border-t border-line" data-testid="fiscal-month">
                    <td className={`${tdCls} capitalize`}>{month(m.month)}</td>
                    <td className={`${tdCls} text-right`}>{m.tickets}</td>
                    <td className={`${tdCls} text-right`}>{formatTotals(m.net, locale)}</td>
                    <td className={`${tdCls} text-right`}>
                      {formatMoney(m.netInCdf, 'CDF', locale)}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-line font-bold">
                  <td className={tdCls}>{t('fiscal.total')}</td>
                  <td className={`${tdCls} text-right`}>{report.total.tickets}</td>
                  <td className={`${tdCls} text-right`}>
                    {formatTotals(report.total.net, locale)}
                  </td>
                  <td className={`${tdCls} text-right`} data-testid="fiscal-total">
                    {formatMoney(report.total.netInCdf, 'CDF', locale)}
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
          <div className="grid gap-4 md:grid-cols-2">
            <section className={`${cardCls} p-4`}>
              <h3 className="mb-2 text-base font-bold">{t('fiscal.vat')}</h3>
              <table className="w-full text-sm">
                <tbody>
                  {report.byTax.map((r) => (
                    <tr key={r.key} className="border-t border-line">
                      <td className={tdCls}>{r.label}</td>
                      <td className={`${tdCls} text-right`}>
                        {t('fiscal.vatAmount', {
                          amount: formatMoney(r.netInCdf - r.netHtInCdf, 'CDF', locale),
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className={`${cardCls} p-4`}>
              <h3 className="mb-2 text-base font-bold">{t('fiscal.payments')}</h3>
              <table className="w-full text-sm">
                <tbody>
                  {report.byMethod.map((m) => (
                    <tr key={m.method} className="border-t border-line">
                      <td className={tdCls}>{t(`pay.methods.${m.method}`)}</td>
                      <td className={`${tdCls} text-right`}>{formatTotals(m.amount, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
