/**
 * E10 — rapports (F13.1 → F13.4, F12.4).
 *
 * Onglets : ventes, remises / offerts / annulations, meilleures et moins
 * bonnes ventes, stock, commissions. Période par dates ou par journées de
 * caisse (Z), filtres, export PDF et Excel. Un serveur sans le droit
 * « report.view » ne voit que ses ventes et sa commission (contrôlé par le
 * serveur).
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import {
  PAYMENT_METHOD_VALUES,
  formatMoney,
  type CommissionReport,
  type DiscountReport,
  type ProductsReport,
  type ReportKind,
  type SalesReport,
  type SalesRow,
  type StockReport,
} from '@restokasa/shared';
import { useCan } from '../auth/store';
import { cardCls, inputCls, primaryBtn, secondaryBtn } from '../catalog/ui';
import { AreaChart } from '../components/charts';
import { ClipboardList } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { FiscalYears } from './FiscalYears';
import { formatTotals } from '../sales/OrderScreen';
import {
  downloadReport,
  useCommissionRates,
  useReport,
  useReportOptions,
  useSetCommission,
  useZDays,
  type ReportParams,
} from './api';

const ALL_TABS: readonly ReportKind[] = ['sales', 'discounts', 'products', 'stock', 'commissions'];
const OWN_TABS: readonly ReportKind[] = ['sales', 'commissions'];

const dateInput = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const startOf = (text: string) => {
  const [y, m, d] = text.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
};

type Preset = 'today' | 'yesterday' | 'week' | 'month' | 'year';

function presetRange(p: Preset): { from: string; to: string } {
  const now = new Date();
  const day = (shift: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + shift);
  switch (p) {
    case 'today':
      return { from: dateInput(day(0)), to: dateInput(day(0)) };
    case 'yesterday':
      return { from: dateInput(day(-1)), to: dateInput(day(-1)) };
    case 'week':
      return { from: dateInput(day(-6)), to: dateInput(day(0)) };
    case 'month':
      return {
        from: dateInput(new Date(now.getFullYear(), now.getMonth(), 1)),
        to: dateInput(day(0)),
      };
    default:
      return { from: dateInput(new Date(now.getFullYear(), 0, 1)), to: dateInput(day(0)) };
  }
}

interface Filters {
  mode: 'dates' | 'z';
  from: string;
  to: string;
  zFrom: string;
  zTo: string;
  stationId: string;
  waiterId: string;
  familyId: string;
  hourFrom: string;
  hourTo: string;
  method: string;
}

/** Filtres de l'écran → paramètres envoyés au serveur (dates locales → instants) */
function paramsOf(f: Filters): ReportParams {
  const period: ReportParams =
    f.mode === 'z' && f.zFrom
      ? { zFrom: Number(f.zFrom), zTo: Number(f.zTo || f.zFrom) }
      : {
          from: startOf(f.from).toISOString(),
          to: new Date(startOf(f.to).getTime() + 24 * 3600 * 1000).toISOString(),
        };
  return {
    ...period,
    ...(f.stationId ? { stationId: f.stationId } : {}),
    ...(f.waiterId ? { waiterId: f.waiterId } : {}),
    ...(f.familyId ? { familyId: f.familyId } : {}),
    ...(f.hourFrom ? { hourFrom: Number(f.hourFrom) } : {}),
    ...(f.hourTo ? { hourTo: Number(f.hourTo) } : {}),
    ...(f.method ? { method: f.method } : {}),
  };
}

export function ReportsPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const tabs = can('report.view') ? ALL_TABS : OWN_TABS;
  const requested = params.get('tab') as ReportKind | null;
  const tab: ReportKind = requested && tabs.includes(requested) ? requested : 'sales';
  // E12 (F14.1) — onglet « Exercices » : années passées et clôture annuelle
  const years = can('report.view') && params.get('tab') === 'years';
  const [filters, setFilters] = useState<Filters>({
    mode: 'dates',
    ...presetRange('today'),
    zFrom: '',
    zTo: '',
    stationId: '',
    waiterId: '',
    familyId: '',
    hourFrom: '',
    hourTo: '',
    method: '',
  });
  const query = paramsOf(filters);
  const [exportError, setExportError] = useState(false);
  const exportAs = async (format: 'pdf' | 'xlsx') => {
    setExportError(!(await downloadReport(tab, format, query)));
  };

  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left" data-testid="reports-page">
      <PageHeader
        title={t('reports.title')}
        subtitle={t('reports.subtitle')}
        icon={ClipboardList}
      />
      <div role="tablist" className="flex flex-wrap gap-2">
        {tabs.map((value) => (
          <button
            key={value}
            role="tab"
            type="button"
            aria-selected={tab === value}
            data-testid={`reports-tab-${value}`}
            className="min-h-10 rounded-xl border-2 border-line px-4 text-sm font-medium aria-selected:border-primary aria-selected:bg-primary aria-selected:text-on-primary"
            onClick={() => setParams({ tab: value }, { replace: true })}
          >
            {t(`reports.tabs.${value}`)}
          </button>
        ))}
        {can('report.view') && (
          <button
            role="tab"
            type="button"
            aria-selected={years}
            data-testid="reports-tab-years"
            className="min-h-10 rounded-xl border-2 border-line px-4 text-sm font-medium aria-selected:border-primary aria-selected:bg-primary aria-selected:text-on-primary"
            onClick={() => setParams({ tab: 'years' }, { replace: true })}
          >
            {t('fiscal.tab')}
          </button>
        )}
      </div>
      {years ? (
        <FiscalYears />
      ) : (
        <>
          <FilterBar filters={filters} onChange={setFilters} tab={tab} />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={secondaryBtn}
              data-testid="reports-pdf"
              onClick={() => void exportAs('pdf')}
            >
              {t('reports.exportPdf')}
            </button>
            <button
              type="button"
              className={secondaryBtn}
              data-testid="reports-xlsx"
              onClick={() => void exportAs('xlsx')}
            >
              {t('reports.exportXlsx')}
            </button>
            {exportError && (
              <span className="text-sm text-danger">{t('reports.exportFailed')}</span>
            )}
          </div>
          {tab === 'sales' && <SalesTab params={query} />}
          {tab === 'discounts' && <DiscountsTab params={query} />}
          {tab === 'products' && <ProductsTab params={query} />}
          {tab === 'stock' && <StockTab params={query} />}
          {tab === 'commissions' && <CommissionsTab params={query} />}
        </>
      )}
    </div>
  );
}

// ——— Période et filtres (règle 3) ———

function FilterBar({
  filters: f,
  onChange,
  tab,
}: {
  filters: Filters;
  onChange: (f: Filters) => void;
  tab: ReportKind;
}) {
  const { t, i18n } = useTranslation();
  const { data: options } = useReportOptions();
  const { data: zDays = [] } = useZDays();
  const set = (patch: Partial<Filters>) => onChange({ ...f, ...patch });
  const salesLike = tab === 'sales' || tab === 'commissions' || tab === 'products';
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const zLabel = (n: number, openedAt: string) =>
    `Z ${n} — ${new Date(openedAt).toLocaleDateString(i18n.language)}`;
  return (
    <div className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="reports-filters">
      <div className="flex flex-wrap items-center gap-2">
        {(['today', 'yesterday', 'week', 'month', 'year'] as const).map((p) => (
          <button
            key={p}
            type="button"
            className={secondaryBtn}
            data-testid={`reports-preset-${p}`}
            onClick={() => set({ mode: 'dates', ...presetRange(p) })}
          >
            {t(`reports.presets.${p}`)}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">{t('reports.period')}</span>
          <select
            className={inputCls}
            value={f.mode}
            data-testid="reports-mode"
            onChange={(e) => set({ mode: e.target.value as Filters['mode'] })}
          >
            <option value="dates">{t('reports.byDates')}</option>
            <option value="z" disabled={zDays.length === 0}>
              {t('reports.byZ')}
            </option>
          </select>
        </label>
        {f.mode === 'dates' ? (
          <>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted">{t('reports.from')}</span>
              <input
                type="date"
                className={inputCls}
                value={f.from}
                data-testid="reports-from"
                onChange={(e) => set({ from: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted">{t('reports.to')}</span>
              <input
                type="date"
                className={inputCls}
                value={f.to}
                data-testid="reports-to"
                onChange={(e) => set({ to: e.target.value })}
              />
            </label>
          </>
        ) : (
          <>
            {(['zFrom', 'zTo'] as const).map((k) => (
              <label key={k} className="flex flex-col gap-1 text-sm">
                <span className="text-muted">{t(`reports.${k}`)}</span>
                <select
                  className={inputCls}
                  value={f[k]}
                  onChange={(e) => set({ [k]: e.target.value })}
                >
                  <option value="">—</option>
                  {zDays
                    .filter((z) => z.closedAt)
                    .map((z) => (
                      <option key={z.number} value={z.number}>
                        {zLabel(z.number, z.openedAt)}
                      </option>
                    ))}
                </select>
              </label>
            ))}
          </>
        )}
        {salesLike && options && (
          <>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted">{t('reports.station')}</span>
              <select
                className={inputCls}
                value={f.stationId}
                onChange={(e) => set({ stationId: e.target.value })}
              >
                <option value="">{t('reports.all')}</option>
                {options.stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {!options.ownOnly && (
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-muted">{t('reports.waiter')}</span>
                <select
                  className={inputCls}
                  value={f.waiterId}
                  data-testid="reports-waiter"
                  onChange={(e) => set({ waiterId: e.target.value })}
                >
                  <option value="">{t('reports.all')}</option>
                  {options.waiters.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted">{t('reports.family')}</span>
              <select
                className={inputCls}
                value={f.familyId}
                onChange={(e) => set({ familyId: e.target.value })}
              >
                <option value="">{t('reports.all')}</option>
                {options.families.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted">{t('reports.hours')}</span>
              <span className="flex gap-1">
                {(['hourFrom', 'hourTo'] as const).map((k) => (
                  <select
                    key={k}
                    className={inputCls}
                    value={f[k]}
                    aria-label={t(`reports.${k}`)}
                    onChange={(e) => set({ [k]: e.target.value })}
                  >
                    <option value="">{k === 'hourFrom' ? '0 h' : '23 h'}</option>
                    {hours.map((h) => (
                      <option key={h} value={h}>
                        {h} h
                      </option>
                    ))}
                  </select>
                ))}
              </span>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted">{t('reports.method')}</span>
              <select
                className={inputCls}
                value={f.method}
                onChange={(e) => set({ method: e.target.value })}
              >
                <option value="">{t('reports.all')}</option>
                {PAYMENT_METHOD_VALUES.map((m) => (
                  <option key={m} value={m}>
                    {t(`pay.methods.${m}`)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
    </div>
  );
}

// ——— Briques d'affichage ———

const thCls = 'px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted';
const tdCls = 'px-2 py-2 align-top';

function Loading() {
  const { t } = useTranslation();
  return <p className="text-sm text-muted">{t('catalog.loading')}</p>;
}

function Empty() {
  const { t } = useTranslation();
  return <p className="text-sm text-muted">{t('reports.empty')}</p>;
}

function Stat({
  label,
  value,
  sub,
  id,
}: {
  label: string;
  value: string;
  sub?: string;
  id: string;
}) {
  return (
    <div className={`${cardCls} flex flex-col gap-1 p-4`}>
      <span className="text-sm text-muted">{label}</span>
      <strong className="text-xl font-extrabold" data-testid={`reports-${id}`}>
        {value}
      </strong>
      {sub && <span className="text-sm text-muted">{sub}</span>}
    </div>
  );
}

// ——— Ventes (règles 1 à 4) ———

const BREAKDOWNS = [
  'byProduct',
  'byFamily',
  'byWaiter',
  'byStation',
  'byDay',
  'byHour',
  'byTax',
] as const;
type Breakdown = (typeof BREAKDOWNS)[number];

function SalesTab({ params }: { params: ReportParams }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { data } = useReport('sales', params);
  const [by, setBy] = useState<Breakdown>('byProduct');
  if (!data) return <Loading />;
  const r: SalesReport = data;
  const cdf = (v: number) => formatMoney(v, 'CDF', locale);
  return (
    <div className="flex flex-col gap-4" data-testid="reports-sales">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          id="net"
          label={t('reports.netTtc')}
          value={formatTotals(r.total.net, locale)}
          sub={t('reports.inCdf', { amount: cdf(r.total.netInCdf) })}
        />
        <Stat
          id="net-ht"
          label={t('reports.netHt')}
          value={formatTotals(r.total.netHt, locale)}
          sub={cdf(r.total.netHtInCdf)}
        />
        <Stat id="tickets" label={t('reports.tickets')} value={String(r.total.tickets)} />
        <Stat
          id="discounts"
          label={t('reports.discountsAndCredits')}
          value={formatTotals(r.total.discount, locale)}
          sub={
            r.total.credited.CDF || r.total.credited.USD
              ? t('reports.credited', { amount: formatTotals(r.total.credited, locale) })
              : undefined
          }
        />
      </div>
      {r.byDay.length > 1 && (
        <div className={`${cardCls} p-4`}>
          <h3 className="mb-2 font-bold">{t('reports.perDay')}</h3>
          <AreaChart
            values={r.byDay.map((d) => d.netInCdf)}
            labels={[r.byDay[0]?.label ?? '', r.byDay[r.byDay.length - 1]?.label ?? '']}
            ariaLabel={t('reports.perDay')}
          />
        </div>
      )}
      {r.byMethod.length > 0 && (
        <div className={`${cardCls} p-4`}>
          <h3 className="mb-2 font-bold">{t('reports.byMethod')}</h3>
          <ul className="flex flex-col gap-1 text-sm" data-testid="reports-methods">
            {r.byMethod.map((m) => (
              <li key={m.method} className="flex justify-between gap-4">
                <span>{t(`pay.methods.${m.method}`)}</span>
                <span>
                  {formatTotals(m.amount, locale)}{' '}
                  <span className="text-muted">({cdf(m.inCdf)})</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={`${cardCls} flex flex-col gap-3 p-4`}>
        <div className="flex flex-wrap gap-2">
          {BREAKDOWNS.map((b) => (
            <button
              key={b}
              type="button"
              aria-pressed={by === b}
              data-testid={`reports-by-${b}`}
              className="min-h-10 rounded-xl border border-line px-3 text-sm aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
              onClick={() => setBy(b)}
            >
              {t(`reports.breakdowns.${b}`)}
            </button>
          ))}
        </div>
        <SalesTable rows={r[by]} withMargin={by === 'byProduct'} />
      </div>
    </div>
  );
}

function SalesTable({ rows, withMargin }: { rows: SalesRow[]; withMargin: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  if (rows.length === 0) return <Empty />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="reports-table">
        <thead>
          <tr className="border-b border-line">
            <th className={thCls}>{t('reports.label')}</th>
            <th className={`${thCls} text-right`}>{t('reports.quantity')}</th>
            <th className={`${thCls} text-right`}>{t('reports.netTtc')}</th>
            <th className={`${thCls} text-right`}>{t('reports.netHt')}</th>
            <th className={`${thCls} text-right`}>{t('reports.cdfEquivalent')}</th>
            {withMargin && <th className={`${thCls} text-right`}>{t('reports.margin')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line last:border-0">
              <td className={tdCls}>
                {r.label || t('reports.none')}
                {withMargin && r.noRecipe && (
                  <span className="ml-2 rounded bg-sunken px-1.5 py-0.5 text-xs text-muted">
                    {t('reports.noRecipe')}
                  </span>
                )}
              </td>
              <td className={`${tdCls} text-right`}>{r.quantity}</td>
              <td className={`${tdCls} text-right`}>{formatTotals(r.net, locale)}</td>
              <td className={`${tdCls} text-right`}>{formatTotals(r.netHt, locale)}</td>
              <td className={`${tdCls} text-right`}>{formatMoney(r.netInCdf, 'CDF', locale)}</td>
              {withMargin && (
                <td className={`${tdCls} text-right`}>
                  {r.noRecipe ? '—' : formatMoney(r.marginInCdf, 'CDF', locale)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ——— Remises, offerts, annulations (règle 5) ———

function DiscountsTab({ params }: { params: ReportParams }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { data } = useReport('discounts', params);
  if (!data) return <Loading />;
  const r: DiscountReport = data;
  return (
    <div className="flex flex-col gap-4" data-testid="reports-discounts">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {r.totals.map((x) => (
          <Stat
            key={x.kind}
            id={`kind-${x.kind}`}
            label={t(`reports.kinds.${x.kind}`)}
            value={formatTotals(x.amount, locale)}
            sub={t('reports.count', { count: x.count })}
          />
        ))}
      </div>
      <div className={`${cardCls} overflow-x-auto p-4`}>
        {r.rows.length === 0 ? (
          <Empty />
        ) : (
          <table className="w-full text-sm" data-testid="reports-table">
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>{t('reports.date')}</th>
                <th className={thCls}>{t('reports.type')}</th>
                <th className={thCls}>{t('reports.ticket')}</th>
                <th className={thCls}>{t('reports.item')}</th>
                <th className={`${thCls} text-right`}>{t('reports.amount')}</th>
                <th className={thCls}>{t('reports.reason')}</th>
                <th className={thCls}>{t('reports.by')}</th>
                <th className={thCls}>{t('reports.approvedBy')}</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((x, i) => (
                <tr key={i} className="border-b border-line last:border-0">
                  <td className={tdCls}>
                    {new Date(x.at).toLocaleString(locale, {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </td>
                  <td className={tdCls}>
                    {t(`reports.kinds.${x.kind}`)}
                    {x.cancelled && (
                      <span className="ml-1 text-muted">({t('reports.cancelled')})</span>
                    )}
                  </td>
                  <td className={tdCls}>{x.ticketNumber}</td>
                  <td className={tdCls}>
                    {x.item
                      ? `${x.quantity ? `${x.quantity} × ` : ''}${x.item}`
                      : t('reports.wholeBill')}
                  </td>
                  <td className={`${tdCls} text-right`}>{formatTotals(x.amount, locale)}</td>
                  <td className={tdCls}>{x.reason ?? '—'}</td>
                  <td className={tdCls}>{x.userName}</td>
                  <td className={tdCls}>{x.approvedByName ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ——— Top / flop (règle 6) ———

function ProductsTab({ params }: { params: ReportParams }) {
  const { t } = useTranslation();
  const { data } = useReport('products', params);
  if (!data) return <Loading />;
  const r: ProductsReport = data;
  const lists = [
    ['topByQuantity', r.topByQuantity],
    ['topByRevenue', r.topByRevenue],
    ['flopByQuantity', r.flopByQuantity],
    ['flopByRevenue', r.flopByRevenue],
  ] as const;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" data-testid="reports-products">
      {lists.map(([key, rows]) => (
        <div key={key} className={`${cardCls} p-4`} data-testid={`reports-${key}`}>
          <h3 className="mb-2 font-bold">{t(`reports.rankings.${key}`)}</h3>
          <SalesTable rows={rows.slice(0, 10)} withMargin />
        </div>
      ))}
    </div>
  );
}

// ——— Stock (règle 7) ———

function StockTab({ params }: { params: ReportParams }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { data } = useReport('stock', params);
  if (!data) return <Loading />;
  const r: StockReport = data;
  return (
    <div className="flex flex-col gap-4" data-testid="reports-stock">
      <Stat
        id="stock-value"
        label={t('reports.stockValue')}
        value={formatTotals(r.value, locale)}
      />
      <div className={`${cardCls} overflow-x-auto p-4`}>
        <h3 className="mb-2 font-bold">
          {t('reports.stockAt', {
            date: new Date(r.to).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }),
          })}
        </h3>
        {r.items.length === 0 ? (
          <Empty />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>{t('reports.item')}</th>
                <th className={`${thCls} text-right`}>{t('reports.quantity')}</th>
                <th className={`${thCls} text-right`}>{t('reports.value')}</th>
              </tr>
            </thead>
            <tbody>
              {r.items.map((i) => (
                <tr key={i.stockItemId} className="border-b border-line last:border-0">
                  <td className={tdCls}>{i.name}</td>
                  <td className={`${tdCls} text-right`}>
                    {i.quantity} {t(`stock.units.${i.unit}`)}
                  </td>
                  <td className={`${tdCls} text-right`}>
                    {formatMoney(i.value, i.currency, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className={`${cardCls} overflow-x-auto p-4`}>
        <h3 className="mb-2 font-bold">{t('reports.movements')}</h3>
        {r.movements.length === 0 ? (
          <Empty />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>{t('reports.item')}</th>
                <th className={thCls}>{t('reports.type')}</th>
                <th className={`${thCls} text-right`}>{t('reports.quantity')}</th>
                <th className={`${thCls} text-right`}>{t('reports.value')}</th>
              </tr>
            </thead>
            <tbody>
              {r.movements.map((m, i) => (
                <tr key={i} className="border-b border-line last:border-0">
                  <td className={tdCls}>{m.name}</td>
                  <td className={tdCls}>{t(`stock.types.${m.type}`)}</td>
                  <td className={`${tdCls} text-right`}>
                    {m.quantity} {t(`stock.units.${m.unit}`)}
                  </td>
                  <td className={`${tdCls} text-right`}>
                    {formatMoney(m.value, m.currency, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className={`${cardCls} overflow-x-auto p-4`}>
        <h3 className="mb-2 font-bold">{t('reports.differences')}</h3>
        {r.differences.length === 0 ? (
          <Empty />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>{t('reports.date')}</th>
                <th className={thCls}>{t('reports.item')}</th>
                <th className={`${thCls} text-right`}>{t('reports.expected')}</th>
                <th className={`${thCls} text-right`}>{t('reports.counted')}</th>
                <th className={`${thCls} text-right`}>{t('reports.difference')}</th>
                <th className={`${thCls} text-right`}>{t('reports.value')}</th>
              </tr>
            </thead>
            <tbody>
              {r.differences.map((d, i) => (
                <tr key={i} className="border-b border-line last:border-0">
                  <td className={tdCls}>{new Date(d.at).toLocaleDateString(locale)}</td>
                  <td className={tdCls}>{d.name}</td>
                  <td className={`${tdCls} text-right`}>{d.expected ?? '—'}</td>
                  <td className={`${tdCls} text-right`}>{d.counted ?? '—'}</td>
                  <td className={`${tdCls} text-right`}>{d.difference}</td>
                  <td className={`${tdCls} text-right`}>
                    {formatMoney(d.value, d.currency, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ——— Commissions (règle 10) ———

function CommissionsTab({ params }: { params: ReportParams }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const can = useCan();
  const { data } = useReport('commissions', params);
  const manage = can('users.manage') && can('report.view');
  const { data: rates = [] } = useCommissionRates(manage);
  if (!data) return <Loading />;
  const r: CommissionReport = data;
  return (
    <div className="flex flex-col gap-4" data-testid="reports-commissions">
      <p className="text-sm text-muted">{t('reports.commissionInfo')}</p>
      <div className={`${cardCls} overflow-x-auto p-4`}>
        {r.rows.length === 0 ? (
          <Empty />
        ) : (
          <table className="w-full text-sm" data-testid="reports-table">
            <thead>
              <tr className="border-b border-line">
                <th className={thCls}>{t('reports.waiter')}</th>
                <th className={`${thCls} text-right`}>{t('reports.rate')}</th>
                <th className={`${thCls} text-right`}>{t('reports.sales')}</th>
                <th className={`${thCls} text-right`}>{t('reports.commission')}</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((x) => (
                <tr key={x.waiterId} className="border-b border-line last:border-0">
                  <td className={tdCls}>{x.name}</td>
                  <td className={`${tdCls} text-right`}>
                    {(x.rateBp / 100).toLocaleString(locale)} %
                  </td>
                  <td className={`${tdCls} text-right`}>{formatTotals(x.sales, locale)}</td>
                  <td
                    className={`${tdCls} text-right font-semibold`}
                    data-testid="reports-commission"
                  >
                    {formatTotals(x.commission, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {manage && rates.length > 0 && (
        <div className={`${cardCls} flex flex-col gap-2 p-4`} data-testid="reports-rates">
          <h3 className="font-bold">{t('reports.rates')}</h3>
          {rates.map((u) => (
            <RateRow key={u.id} id={u.id} name={u.name} bp={u.commissionBp} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Taux saisi en % (2 décimales au plus), envoyé en points de base */
function RateRow({ id, name, bp }: { id: string; name: string; bp: number }) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState((bp / 100).toLocaleString(i18n.language));
  const save = useSetCommission();
  const parsed = /^\d{1,3}([.,]\d{1,2})?$/.test(text.trim())
    ? Math.round(Number(text.trim().replace(',', '.')) * 100)
    : null;
  const valid = parsed !== null && parsed <= 10_000;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-40">{name}</span>
      <input
        className={`${inputCls} w-24`}
        inputMode="decimal"
        value={text}
        aria-label={t('reports.rateOf', { name })}
        data-testid={`rate-${name}`}
        onChange={(e) => setText(e.target.value)}
      />
      <span>%</span>
      <button
        type="button"
        className={primaryBtn}
        disabled={!valid || parsed === bp || save.isPending}
        data-testid={`rate-save-${name}`}
        onClick={() => valid && save.mutate({ id, commissionBp: parsed })}
      >
        {t('catalog.save')}
      </button>
    </div>
  );
}
