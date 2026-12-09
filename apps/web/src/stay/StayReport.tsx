/**
 * E20 (règles 8 à 10, F19.11) — rapport de l'hôtel pour le gérant : taux
 * d'occupation, prix moyen par nuit, revenu par chambre disponible, passages,
 * arrivées et départs, sur un mois. Tous les chiffres viennent du serveur.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatMoney } from '@restokasa/shared';
import { cardCls, inputCls } from '../catalog/ui';
import { useStayReport } from './api';

const monthStart = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

const nextMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

export function StayReportTab() {
  const { t, i18n } = useTranslation();
  const [month, setMonth] = useState(monthStart());
  const { data: r } = useStayReport(`${month}-01`, `${nextMonth(month)}-01`);
  const both = (v: { CDF: number; USD: number }) =>
    [
      v.USD !== 0 || v.CDF === 0 ? formatMoney(v.USD, 'USD', i18n.language) : '',
      v.CDF !== 0 ? formatMoney(v.CDF, 'CDF', i18n.language) : '',
    ]
      .filter(Boolean)
      .join(' + ');
  const max = Math.max(1, r?.rooms ?? 1);
  return (
    <div className="flex flex-col gap-4" data-testid="stay-report">
      <label className="flex items-center gap-2 text-sm font-medium">
        {t('stay.report.month')}
        <input
          type="month"
          className={`${inputCls} w-44`}
          data-testid="stay-report-month"
          value={month}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
        />
      </label>
      {r && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label={t('stay.report.occupancy')}
              value={`${(r.occupancyBp / 100).toLocaleString(i18n.language, { maximumFractionDigits: 1 })} %`}
              hint={t('stay.report.sold', { sold: r.sold, available: r.available })}
              testId="stay-report-occupancy"
            />
            <Stat
              label={t('stay.report.averageRate')}
              value={both(r.averageRate)}
              hint={t('stay.report.perNight')}
              testId="stay-report-adr"
            />
            <Stat
              label={t('stay.report.revPar')}
              value={both(r.revPar)}
              hint={t('stay.report.perRoom')}
              testId="stay-report-revpar"
            />
            <Stat
              label={t('stay.report.revenue')}
              value={both(r.revenue)}
              hint={t('stay.report.passages', {
                count: r.passages.count,
                amount: both(r.passages.revenue),
              })}
              testId="stay-report-revenue"
            />
          </div>
          <p className="text-sm text-muted">
            {t('stay.report.moves', { arrivals: r.arrivals, departures: r.departures })}
          </p>
          <section className={`${cardCls} p-4`}>
            <h3 className="mb-2 text-sm font-semibold">{t('stay.report.byDay')}</h3>
            <div className="flex h-32 items-end gap-0.5" aria-hidden="true">
              {r.byDay.map((d) => (
                <div
                  key={d.date}
                  title={`${d.date} : ${d.sold}`}
                  className="flex-1 rounded-t bg-primary/70"
                  style={{ height: `${(d.sold / max) * 100}%`, minHeight: d.sold ? 2 : 0 }}
                />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  testId,
}: {
  label: string;
  value: string;
  hint: string;
  testId: string;
}) {
  return (
    <div className={`${cardCls} flex flex-col gap-1 p-4`} data-testid={testId}>
      <span className="text-sm font-medium text-muted">{label}</span>
      <strong className="text-2xl">{value}</strong>
      <span className="text-xs text-muted">{hint}</span>
    </div>
  );
}
