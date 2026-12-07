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
import { formatMoney, type Dashboard } from '@restokasa/shared';
import { AreaChart, Donut } from '../components/charts';
import { METHOD_STYLE } from '../pages/HomePage';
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
      <Alerts d={d} />
      <div className="rounded-2xl border border-line bg-surface p-5 text-left shadow-sm">
        <h3 className="text-lg font-bold">{t('dash.hourly')}</h3>
        <p className="mb-2 text-sm text-muted" data-testid="dash-compare-legend">
          {t('dash.hourlyLegend')}
        </p>
        <AreaChart
          values={d.hourlyCdf.slice(6)}
          compare={d.charts.hourlyLastWeekCdf.slice(6)}
          labels={['6 h', '12 h', '18 h', '23 h']}
          ariaLabel={t('dash.hourly')}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {([7, 30] as const).map((n) => {
          const days = d.charts.days.slice(-n);
          const total = days.reduce((s, x) => s + x.netInCdf, 0);
          return (
            <div key={n} className="rounded-2xl border border-line bg-surface p-5 text-left shadow-sm" data-testid={`dash-days-${n}`}>
              <h3 className="text-lg font-bold">{t('dash.lastDays', { count: n })}</h3>
              <p className="mb-2 text-sm text-muted">{formatMoney(total, 'CDF', locale)}</p>
              <AreaChart
                values={days.map((x) => x.netInCdf)}
                labels={[shortDay(days[0]?.day, locale), shortDay(days[days.length - 1]?.day, locale)]}
                ariaLabel={t('dash.lastDays', { count: n })}
              />
            </div>
          );
        })}
      </div>
      {d.byMethod.length > 0 && (
        <div className="rounded-2xl border border-line bg-surface p-5 text-left shadow-sm">
          <h3 className="mb-2 text-lg font-bold">{t('dash.byMethod')}</h3>
          <div className="flex flex-wrap items-center gap-6">
            <Donut
              segments={d.byMethod.map((m) => ({
                key: m.method,
                value: m.inCdf,
                color: METHOD_STYLE[m.method].color,
              }))}
              size={120}
            />
            <ul className="flex min-w-60 flex-1 flex-col gap-1 text-base" data-testid="dash-methods">
              {d.byMethod.map((m) => (
                <li key={m.method} className="flex justify-between gap-4">
                  <span className="flex items-center gap-2">
                    <span
                      className="inline-block h-3 w-3 rounded-full"
                      style={{ background: METHOD_STYLE[m.method].color }}
                      aria-hidden="true"
                    />
                    {t(`pay.methods.${m.method}`)}
                  </span>
                  <span>{formatTotals(m.amount, locale)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

const shortDay = (day: string | undefined, locale: string) => {
  if (!day) return '';
  const [y, m, dd] = day.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, dd ?? 1).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
  });
};

/** E10 (règle 9) — alertes du gérant ; rien n'est affiché quand tout va bien */
function Alerts({ d }: { d: Dashboard }) {
  const { t, i18n } = useTranslation();
  const a = d.alerts;
  const items: Array<{ id: string; text: string }> = [];
  if (a.lowStock.length > 0) {
    items.push({
      id: 'low-stock',
      text: t('dash.alerts.lowStock', {
        count: a.lowStock.length,
        names: a.lowStock.slice(0, 5).map((x) => x.name).join(', '),
      }),
    });
  }
  for (const s of a.staleCashSessions) {
    items.push({
      id: `cash-${s.id}`,
      text: t('dash.alerts.staleCash', {
        name: s.userName,
        date: new Date(s.openedAt).toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' }),
      }),
    });
  }
  if (a.lateUploads > 0) {
    items.push({ id: 'uploads', text: t('dash.alerts.lateUploads', { count: a.lateUploads }) });
  }
  for (const inv of a.overdueInvoices) {
    items.push({
      id: `inv-${inv.id}`,
      text: t('dash.alerts.overdueInvoice', {
        supplier: inv.supplierName,
        number: inv.number,
        date: new Date(inv.dueDate).toLocaleDateString(i18n.language),
      }),
    });
  }
  if (items.length === 0) return null;
  return (
    <div
      className="rounded-2xl border border-danger bg-danger-soft p-5 text-left shadow-sm"
      role="status"
      data-testid="dash-alerts"
    >
      <h3 className="mb-2 text-lg font-bold text-danger-ink">{t('dash.alerts.title')}</h3>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-base">
        {items.map((x) => (
          <li key={x.id} data-testid={`dash-alert-${x.id.split('-')[0]}`}>
            {x.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
