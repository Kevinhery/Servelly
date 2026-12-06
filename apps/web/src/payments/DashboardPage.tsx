import { useTranslation } from 'react-i18next';
import {
  Banknote,
  BarChart3,
  Calculator,
  ClipboardList,
  Receipt,
  Users,
} from '../components/icons';
import { PageHeader, StatCard } from '../components/PageHeader';
import { formatMoney } from '@restokasa/shared';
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
  if (!d) return <p className="text-base">{t('catalog.loading')}</p>;
  return (
    <div className="flex w-full max-w-5xl flex-col gap-4" data-testid="dashboard">
      <PageHeader title={t('dash.title')} icon={BarChart3} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          id="revenue"
          icon={Banknote}
          label={t('dash.revenue')}
          value={formatTotals(d.revenue, locale)}
          sub={
            d.rateScaled !== null
              ? t('dash.inCdf', {
                  amount: formatMoney(d.revenueInCdf, 'CDF', locale),
                  rate: formatRate(d.rateScaled, locale),
                })
              : undefined
          }
        />
        <StatCard id="tickets" icon={Receipt} label={t('dash.tickets')} value={String(d.tickets)} />
        <StatCard id="covers" icon={Users} label={t('dash.covers')} value={String(d.covers)} />
        <StatCard
          id="average"
          icon={Calculator}
          label={t('dash.average')}
          value={formatMoney(d.averageTicketCdf, 'CDF', locale)}
        />
        <StatCard
          id="open"
          icon={ClipboardList}
          label={t('dash.open', { count: d.openTickets })}
          value={formatTotals(d.openAmount, locale)}
        />
      </div>
      {d.byMethod.length > 0 && (
        <div className="rounded-2xl border border-line bg-surface p-5 text-left shadow-sm">
          <h3 className="mb-2 text-lg font-bold">{t('dash.byMethod')}</h3>
          <ul className="flex flex-col gap-1 text-base" data-testid="dash-methods">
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
