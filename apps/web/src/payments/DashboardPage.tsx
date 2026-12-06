import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatMoney } from '@restokasa/shared';
import { secondaryBtn } from '../catalog/ui';
import { formatTotals } from '../sales/OrderScreen';
import { useDashboard } from './api';
import { formatRate } from './format';

/**
 * F1.2 — tableau de bord du jour (minuit → minuit en attendant les clôtures
 * de l'étape E5), mis à jour en temps réel à chaque vente.
 */
export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { data: d } = useDashboard();
  if (!d) return <p className="text-lg">{t('catalog.loading')}</p>;
  const card = (id: string, label: string, value: string, sub?: string) => (
    <div
      className="flex flex-col gap-1 rounded-2xl bg-white p-5 text-left shadow dark:bg-stone-800"
      id={id}
    >
      <span className="text-base opacity-70">{label}</span>
      <strong className="text-3xl" data-testid={`dash-${id}`}>
        {value}
      </strong>
      {sub && <span className="text-base opacity-70">{sub}</span>}
    </div>
  );
  return (
    <div className="flex w-full max-w-5xl flex-col gap-4" data-testid="dashboard">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold">{t('dash.title')}</h2>
        <Link to=".." relative="path" className={`${secondaryBtn} flex items-center`}>
          {t('catalog.backHome')}
        </Link>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {card(
          'revenue',
          t('dash.revenue'),
          formatTotals(d.revenue, locale),
          d.rateScaled !== null
            ? t('dash.inCdf', {
                amount: formatMoney(d.revenueInCdf, 'CDF', locale),
                rate: formatRate(d.rateScaled, locale),
              })
            : undefined,
        )}
        {card('tickets', t('dash.tickets'), String(d.tickets))}
        {card('covers', t('dash.covers'), String(d.covers))}
        {card('average', t('dash.average'), formatMoney(d.averageTicketCdf, 'CDF', locale))}
        {card('open', t('dash.open', { count: d.openTickets }), formatTotals(d.openAmount, locale))}
      </div>
      {d.byMethod.length > 0 && (
        <div className="rounded-2xl bg-white p-5 text-left shadow dark:bg-stone-800">
          <h3 className="mb-2 text-xl font-semibold">{t('dash.byMethod')}</h3>
          <ul className="flex flex-col gap-1 text-lg" data-testid="dash-methods">
            {d.byMethod.map((m) => (
              <li key={m.method} className="flex justify-between">
                <span>{t(`pay.methods.${m.method}`)}</span>
                <span>{formatTotals(m.amount, locale)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
