/**
 * Clôture de caisse (E5 : F3.8, F11.1 → F11.6).
 *
 * - « Ma caisse » : ouverture avec un fond en francs et un fond en dollars,
 *   espèces attendues, sorties de caisse, tiroir, comptage et relevés à la
 *   clôture, puis écarts calculés par le serveur ;
 * - « Journée » (gérant) : rapport X, clôture générale (Z), Z passés,
 *   vérification de leur intégrité.
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DECLARED_METHOD_VALUES,
  formatMoney,
  parseMoneyInput,
  type CashReport,
  type CashSessionView,
  type CashStatus,
  type MethodDifferenceView,
} from '@restokasa/shared';
import { useCan } from '../auth/store';
import {
  Field,
  Modal,
  cardCls,
  dangerBtn,
  inputCls,
  primaryBtn,
  secondaryBtn,
  useErrorText,
} from '../catalog/ui';
import { Banknote, Lock, Printer, ShieldCheck, Vault } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { formatRate } from '../payments/format';
import {
  useCashDay,
  useCashOutflow,
  useCashStatus,
  useCloseCash,
  useCloseDay,
  useOpenCash,
  useOpenDrawer,
  usePrintX,
  useReprintZ,
  useVerifyZ,
  useZReports,
} from './api';
import { DayBlockedActions, UploadCard } from './uploads';
import { ApiError } from '../api';

type Cur = 'CDF' | 'USD';
type PerCurrency = { CDF: number; USD: number };

function useMoney() {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  return {
    locale,
    one: (amount: number, currency: Cur) => formatMoney(amount, currency, locale),
    both: (v: PerCurrency) =>
      `${formatMoney(v.CDF, 'CDF', locale)} · ${formatMoney(v.USD, 'USD', locale)}`,
  };
}

function Message({ ok, error }: { ok?: string | null; error?: string | null }) {
  if (error)
    return (
      <p role="alert" className="text-sm text-danger-ink">
        {error}
      </p>
    );
  if (ok)
    return (
      <p role="status" className="text-sm text-success-ink">
        {ok}
      </p>
    );
  return null;
}

function Row({
  label,
  value,
  strong,
  id,
}: {
  label: string;
  value: string;
  strong?: boolean;
  id?: string;
}) {
  return (
    <div className={`flex justify-between gap-4 text-sm ${strong ? 'font-bold' : ''}`}>
      <span>{label}</span>
      <span className="tabular-nums" {...(id ? { 'data-testid': id } : {})}>
        {value}
      </span>
    </div>
  );
}

/** Détail des espèces : fond, reçu, rendu, sorties, avoirs, attendu (calculé au serveur) */
function CashBreakdown({ cash, testid }: { cash: CashSessionView['cash']; testid?: string }) {
  const { t } = useTranslation();
  const { both } = useMoney();
  return (
    <div className="flex flex-col gap-1">
      <Row label={t('cash.float')} value={both(cash.float)} />
      <Row label={t('cash.received')} value={both(cash.received)} />
      <Row label={t('cash.change')} value={both(cash.change)} />
      <Row label={t('cash.outflows')} value={both(cash.outflows)} />
      <Row label={t('cash.refunds')} value={both(cash.refunds)} />
      <Row
        label={t('cash.expected')}
        value={both(cash.expected)}
        strong
        {...(testid ? { id: testid } : {})}
      />
    </div>
  );
}

function Differences({ diffs }: { diffs: MethodDifferenceView[] }) {
  const { t } = useTranslation();
  const { both } = useMoney();
  return (
    <table className="w-full text-sm" data-testid="cash-differences">
      <thead>
        <tr className="text-left text-muted">
          <th className="py-1 font-medium">{t('cash.method')}</th>
          <th className="py-1 text-right font-medium">{t('cash.expectedShort')}</th>
          <th className="py-1 text-right font-medium">{t('cash.counted')}</th>
          <th className="py-1 text-right font-medium">{t('cash.difference')}</th>
        </tr>
      </thead>
      <tbody>
        {diffs.map((d) => {
          const off = d.difference.CDF !== 0 || d.difference.USD !== 0;
          return (
            <tr key={d.method} className="border-t border-line">
              <td className="py-1">{t(`pay.methods.${d.method}`)}</td>
              <td className="py-1 text-right tabular-nums">{both(d.expected)}</td>
              <td className="py-1 text-right tabular-nums">{both(d.counted)}</td>
              <td
                className={`py-1 text-right font-bold tabular-nums ${off ? 'text-danger-ink' : 'text-success-ink'}`}
                data-testid={`cash-diff-${d.method}`}
              >
                {both(d.difference)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function OpenCash() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const open = useOpenCash();
  const [cdf, setCdf] = useState('');
  const [usd, setUsd] = useState('');
  const floatCdf = parseMoneyInput(cdf || '0', 'CDF');
  const floatUsd = parseMoneyInput(usd || '0', 'USD');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (floatCdf === null || floatUsd === null) return;
    open.mutate({ floatCdf, floatUsd });
  };
  return (
    <form
      className={`${cardCls} flex flex-col gap-3 p-4`}
      onSubmit={submit}
      data-testid="cash-open-form"
    >
      <h3 className="text-base font-bold">{t('cash.openTitle')}</h3>
      <p className="text-sm text-muted">{t('cash.openHint')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('cash.floatCdf')}>
          <input
            className={inputCls}
            inputMode="numeric"
            value={cdf}
            placeholder="0"
            onChange={(e) => setCdf(e.target.value)}
            data-testid="cash-float-cdf"
          />
        </Field>
        <Field label={t('cash.floatUsd')}>
          <input
            className={inputCls}
            inputMode="decimal"
            value={usd}
            placeholder="0"
            onChange={(e) => setUsd(e.target.value)}
            data-testid="cash-float-usd"
          />
        </Field>
      </div>
      <button
        type="submit"
        className={`${primaryBtn} min-h-12 self-start`}
        disabled={floatCdf === null || floatUsd === null || open.isPending}
        data-testid="cash-open"
      >
        <Vault size={16} aria-hidden="true" />
        {t('cash.open')}
      </button>
      <Message error={open.isError ? errorText(open.error) : null} />
      {/* E16 — clôture d'hier pas encore envoyée : Réessayer ou ouverture de secours */}
      {open.error instanceof ApiError && open.error.messageKey === 'errors.dayUploadPending' && (
        <DayBlockedActions
          onUnblocked={() => {
            if (floatCdf !== null && floatUsd !== null) open.mutate({ floatCdf, floatUsd });
          }}
        />
      )}
    </form>
  );
}

function OutflowDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const outflow = useCashOutflow();
  const [currency, setCurrency] = useState<Cur>('CDF');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [voucherRef, setVoucherRef] = useState('');
  const minor = parseMoneyInput(amount, currency);
  const valid =
    minor !== null && minor > 0 && reason.trim().length >= 2 && voucherRef.trim() !== '';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || minor === null) return;
    const res = await outflow
      .mutateAsync({
        currency,
        amount: minor,
        reason: reason.trim(),
        voucherRef: voucherRef.trim(),
      })
      .catch(() => undefined);
    if (res) onClose();
  };
  return (
    <Modal title={t('cash.outflowTitle')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <div className="flex gap-2">
          {(['CDF', 'USD'] as const).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={currency === c}
              className={`${secondaryBtn} aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary`}
              onClick={() => setCurrency(c)}
              data-testid={`outflow-currency-${c}`}
            >
              {c === 'CDF' ? 'FC' : '$'}
            </button>
          ))}
        </div>
        <Field label={t('cash.amount')}>
          <input
            className={inputCls}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            data-testid="outflow-amount"
          />
        </Field>
        <Field label={t('cash.reason')}>
          <input
            className={inputCls}
            value={reason}
            maxLength={200}
            placeholder={t('cash.reasonHint')}
            onChange={(e) => setReason(e.target.value)}
            data-testid="outflow-reason"
          />
        </Field>
        <Field label={t('cash.voucher')}>
          <input
            className={inputCls}
            value={voucherRef}
            maxLength={60}
            placeholder={t('cash.voucherHint')}
            onChange={(e) => setVoucherRef(e.target.value)}
            data-testid="outflow-voucher"
          />
        </Field>
        <button
          type="submit"
          className={`${primaryBtn} self-start`}
          disabled={!valid || outflow.isPending}
          data-testid="outflow-submit"
        >
          {t('cash.outflowSubmit')}
        </button>
        <Message error={outflow.isError ? errorText(outflow.error) : null} />
      </form>
    </Modal>
  );
}

function DrawerDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const drawer = useOpenDrawer();
  const [reason, setReason] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const res = await drawer.mutateAsync(reason.trim()).catch(() => undefined);
    if (res) onClose();
  };
  return (
    <Modal title={t('cash.drawerTitle')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <Field label={t('cash.reason')}>
          <input
            className={inputCls}
            value={reason}
            maxLength={200}
            placeholder={t('cash.drawerHint')}
            onChange={(e) => setReason(e.target.value)}
            data-testid="drawer-reason"
          />
        </Field>
        <button
          type="submit"
          className={`${primaryBtn} self-start`}
          disabled={reason.trim().length < 2 || drawer.isPending}
          data-testid="drawer-submit"
        >
          {t('cash.drawerSubmit')}
        </button>
        <Message error={drawer.isError ? errorText(drawer.error) : null} />
      </form>
    </Modal>
  );
}

/** F11.2, F11.3 — comptage billet par billet et relevés par moyen de paiement */
function CloseDialog({
  status,
  session,
  onClose,
  onClosed,
}: {
  status: CashStatus;
  session: CashSessionView;
  onClose: () => void;
  onClosed: (s: CashSessionView) => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { one } = useMoney();
  const close = useCloseCash();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [declared, setDeclared] = useState<Record<string, string>>({});
  // Relevés demandés pour les moyens encaissés dans cette caisse
  const methods = DECLARED_METHOD_VALUES.filter((m) =>
    session.byMethod.some((b) => b.method === m),
  );
  const qty = (c: Cur, d: number) => {
    const v = counts[`${c}-${d}`] ?? '';
    return v === '' ? 0 : /^\d{1,6}$/.test(v) ? Number(v) : null;
  };
  const lines = (c: Cur) =>
    status.denominations[c].map((d) => ({ denomination: d, quantity: qty(c, d) }));
  const countsValid = (['CDF', 'USD'] as const).every((c) =>
    lines(c).every((l) => l.quantity !== null),
  );
  const declaredValue = (m: string, c: Cur) => parseMoneyInput(declared[`${m}-${c}`] || '0', c);
  const declaredValid = methods.every(
    (m) => declaredValue(m, 'CDF') !== null && declaredValue(m, 'USD') !== null,
  );
  // Affichage seulement : le serveur refait le compte et calcule les écarts
  const subtotal = (c: Cur) => lines(c).reduce((s, l) => s + l.denomination * (l.quantity ?? 0), 0);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!countsValid || !declaredValid) return;
    const body = {
      counts: {
        CDF: lines('CDF').filter((l) => l.quantity) as Array<{
          denomination: number;
          quantity: number;
        }>,
        USD: lines('USD').filter((l) => l.quantity) as Array<{
          denomination: number;
          quantity: number;
        }>,
      },
      declared: Object.fromEntries(
        methods.map((m) => [
          m,
          { CDF: declaredValue(m, 'CDF') ?? 0, USD: declaredValue(m, 'USD') ?? 0 },
        ]),
      ),
    };
    const res = await close.mutateAsync(body).catch(() => undefined);
    if (res) onClosed(res);
  };

  return (
    <Modal title={t('cash.closeTitle')} onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={submit} data-testid="cash-close-form">
        <p className="text-sm text-muted">{t('cash.countHint')}</p>
        {(['CDF', 'USD'] as const).map((c) => (
          <fieldset key={c} className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-bold">
              {t(c === 'CDF' ? 'cash.countCdf' : 'cash.countUsd')}
            </legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {status.denominations[c].map((d) => (
                <label key={d} className="flex items-center gap-2 text-sm">
                  <span className="w-20 shrink-0 text-right tabular-nums">{one(d, c)}</span>
                  <span aria-hidden="true">×</span>
                  <input
                    className={`${inputCls} min-h-10! w-16`}
                    inputMode="numeric"
                    value={counts[`${c}-${d}`] ?? ''}
                    placeholder="0"
                    aria-label={t('cash.countOf', { value: one(d, c) })}
                    onChange={(e) => setCounts({ ...counts, [`${c}-${d}`]: e.target.value })}
                    data-testid={`count-${c}-${d}`}
                  />
                </label>
              ))}
            </div>
            <p className="text-sm">
              {t('cash.countedTotal')} :{' '}
              <strong data-testid={`count-total-${c}`}>{one(subtotal(c), c)}</strong>
            </p>
          </fieldset>
        ))}
        {methods.length > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-bold">{t('cash.declaredTitle')}</legend>
            <p className="text-sm text-muted">{t('cash.declaredHint')}</p>
            {methods.map((m) => (
              <div key={m} className="grid grid-cols-[8rem_1fr_1fr] items-center gap-2 text-sm">
                <span>{t(`pay.methods.${m}`)}</span>
                {(['CDF', 'USD'] as const).map((c) => (
                  <input
                    key={c}
                    className={`${inputCls} min-h-10!`}
                    inputMode="decimal"
                    placeholder={c === 'CDF' ? 'FC' : '$'}
                    value={declared[`${m}-${c}`] ?? ''}
                    onChange={(e) => setDeclared({ ...declared, [`${m}-${c}`]: e.target.value })}
                    data-testid={`declared-${m}-${c}`}
                  />
                ))}
              </div>
            ))}
          </fieldset>
        )}
        <button
          type="submit"
          className={`${primaryBtn} min-h-12 self-start`}
          disabled={!countsValid || !declaredValid || close.isPending}
          data-testid="cash-close-submit"
        >
          <Lock size={16} aria-hidden="true" />
          {t('cash.closeSubmit')}
        </button>
        <Message error={close.isError ? errorText(close.error) : null} />
      </form>
    </Modal>
  );
}

function MyCash() {
  const { t } = useTranslation();
  const { both, locale } = useMoney();
  const can = useCan();
  const { data: status } = useCashStatus();
  const [dialog, setDialog] = useState<'outflow' | 'drawer' | 'close' | null>(null);
  const [closed, setClosed] = useState<CashSessionView | null>(null);
  if (!status) return null;
  const s = status.session;
  return (
    <section className="flex flex-col gap-3" data-testid="my-cash">
      <h3 className="text-lg font-bold">{t('cash.mine')}</h3>
      {closed && (
        <div className={`${cardCls} flex flex-col gap-2 p-4`} data-testid="cash-closed">
          <p className="text-sm font-semibold text-success-ink">{t('cash.closedDone')}</p>
          {closed.differences && <Differences diffs={closed.differences} />}
        </div>
      )}
      {!s ? (
        <OpenCash />
      ) : (
        <div className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="cash-session">
          <p className="text-sm text-muted">
            {t('cash.openedAt', {
              time: new Date(s.openedAt).toLocaleTimeString(locale, {
                hour: '2-digit',
                minute: '2-digit',
              }),
              day: status.day?.number ?? '',
            })}
          </p>
          <CashBreakdown cash={s.cash} testid="cash-expected" />
          {s.byMethod.length > 0 && (
            <div className="flex flex-col gap-1 border-t border-line pt-2">
              <p className="text-sm font-semibold">{t('cash.byMethod')}</p>
              {s.byMethod.map((m) => (
                <Row key={m.method} label={t(`pay.methods.${m.method}`)} value={both(m.amount)} />
              ))}
            </div>
          )}
          {s.outflows.length > 0 && (
            <ul
              className="flex flex-col gap-1 border-t border-line pt-2 text-sm"
              data-testid="cash-outflow-list"
            >
              {s.outflows.map((o) => (
                <li key={o.id} className="flex justify-between gap-4">
                  <span>
                    {o.reason} · {o.voucherRef}
                  </span>
                  <span className="tabular-nums">{formatMoney(o.amount, o.currency, locale)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => setDialog('outflow')}
              data-testid="cash-outflow"
            >
              <Banknote size={16} aria-hidden="true" />
              {t('cash.outflowTitle')}
            </button>
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => setDialog('drawer')}
              data-testid="drawer-open"
            >
              {t('cash.drawerTitle')}
            </button>
            {can('cash.close') && (
              <button
                type="button"
                className={primaryBtn}
                onClick={() => setDialog('close')}
                data-testid="cash-close"
              >
                <Lock size={16} aria-hidden="true" />
                {t('cash.closeTitle')}
              </button>
            )}
          </div>
        </div>
      )}
      {dialog === 'outflow' && <OutflowDialog onClose={() => setDialog(null)} />}
      {dialog === 'drawer' && <DrawerDialog onClose={() => setDialog(null)} />}
      {dialog === 'close' && s && (
        <CloseDialog
          status={status}
          session={s}
          onClose={() => setDialog(null)}
          onClosed={(view) => {
            setDialog(null);
            setClosed(view);
          }}
        />
      )}
    </section>
  );
}

function OpenTickets({ report }: { report: CashReport }) {
  const { t } = useTranslation();
  if (report.openTickets.length === 0) return null;
  return (
    <div className="rounded-xl bg-sunken p-3 text-sm" data-testid="z-open-tickets">
      <p className="font-semibold">{t('cash.openTickets', { count: report.openTickets.length })}</p>
      <ul className="mt-1 flex flex-wrap gap-2">
        {report.openTickets.map((o) => (
          <li key={o.id} className="rounded-lg bg-surface px-2 py-1">
            {o.number} ·{' '}
            {o.type === 'table'
              ? t('cash.ticketTable', { name: o.tableName ?? '' })
              : o.type === 'tab'
                ? (o.tabName ?? '')
                : t(`order.types.${o.type}`, { defaultValue: o.type })}{' '}
            · {o.waiterName}
          </li>
        ))}
      </ul>
    </div>
  );
}

function DayReport() {
  const { t } = useTranslation();
  const { both, one, locale } = useMoney();
  const errorText = useErrorText();
  const can = useCan();
  const { data: report, isLoading } = useCashDay();
  const printX = usePrintX();
  const closeDay = useCloseDay();
  const [confirm, setConfirm] = useState(false);
  const [forceReason, setForceReason] = useState('');
  if (isLoading) return null;
  if (!report) {
    return (
      <p className={`${cardCls} p-4 text-sm text-muted`} data-testid="day-none">
        {t('cash.noDay')}
      </p>
    );
  }
  const openSessions = report.sessions.filter((s) => s.status === 'open');
  const blocked = report.openTickets.length > 0 || openSessions.length > 0;
  // E7 (règle 8) — postes qui n'ont pas encore tout envoyé au principal
  const unsynced = report.unsyncedStations ?? [];
  return (
    <div className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="day-report">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-base font-bold">{t('cash.xTitle', { number: report.day.number })}</h4>
        <span className="text-sm text-muted">{t('cash.xHint')}</span>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Row label={t('dash.tickets')} value={String(report.sales.tickets)} id="x-tickets" />
          <Row label={t('dash.covers')} value={String(report.sales.covers)} />
          <Row
            label={t('cash.creditNotes', { count: report.sales.creditNotes.count })}
            value={both(report.sales.creditNotes.amount)}
          />
          {/* E13 (F15.1) — factures numérotées de la journée, documents en attente du DEF */}
          {(report.invoiceRanges ?? []).map((r) => (
            <Row
              key={r.from}
              label={t('cash.invoices', { from: r.from, to: r.to })}
              value={String(r.count)}
            />
          ))}
          {(report.fiscalPending ?? 0) > 0 && (
            <p className="text-sm text-warning-ink" data-testid="x-fiscal-pending">
              {t('cash.fiscalPending', { count: report.fiscalPending })}
            </p>
          )}
          <Row label={t('dash.revenue')} value={both(report.sales.revenue)} strong id="x-revenue" />
          {report.sales.revenueInCdf !== null && report.rateScaled !== null && (
            <p className="text-right text-xs text-muted">
              {t('dash.inCdf', {
                amount: one(report.sales.revenueInCdf, 'CDF'),
                rate: formatRate(report.rateScaled, locale),
              })}
            </p>
          )}
          {report.byMethod.length > 0 && (
            <div className="mt-2 flex flex-col gap-1 border-t border-line pt-2">
              {report.byMethod.map((m) => (
                <Row key={m.method} label={t(`pay.methods.${m.method}`)} value={both(m.amount)} />
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold">{t('cash.allTills')}</p>
          <CashBreakdown cash={report.cash} />
        </div>
      </div>
      <ul className="flex flex-col gap-2 border-t border-line pt-2" data-testid="day-sessions">
        {report.sessions.map((s) => (
          <li key={s.id} className="flex flex-col gap-1 text-sm">
            <span className="flex justify-between gap-2">
              <strong>{s.userName}</strong>
              <span className={s.status === 'open' ? 'text-accent-ink' : 'text-muted'}>
                {t(s.status === 'open' ? 'cash.tillOpen' : 'cash.tillClosed')}
              </span>
            </span>
            <Row label={t('cash.expected')} value={both(s.cash.expected)} />
            {s.differences && <Differences diffs={s.differences} />}
          </li>
        ))}
      </ul>
      <OpenTickets report={report} />
      {openSessions.length > 0 && (
        <p className="text-sm text-accent-ink" data-testid="z-open-sessions">
          {t('cash.tillsStillOpen', { names: openSessions.map((s) => s.userName).join(', ') })}
        </p>
      )}
      {unsynced.length > 0 && (
        <p className="text-sm text-accent-ink" data-testid="z-unsynced">
          {t('sync.unsynced', { stations: unsynced.join(', ') })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={secondaryBtn}
          onClick={() => printX.mutate()}
          disabled={printX.isPending}
          data-testid="print-x"
        >
          <Printer size={16} aria-hidden="true" />
          {t('cash.printX')}
        </button>
        {can('cash.close_all') && (
          <button
            type="button"
            className={dangerBtn}
            onClick={() => setConfirm(true)}
            disabled={blocked}
            data-testid="z-close"
          >
            <Lock size={16} aria-hidden="true" />
            {t('cash.zClose')}
          </button>
        )}
      </div>
      <Message
        ok={printX.isSuccess ? t('print.sent') : null}
        error={
          printX.isError
            ? errorText(printX.error)
            : closeDay.isError
              ? errorText(closeDay.error)
              : null
        }
      />
      {confirm && (
        <Modal title={t('cash.zClose')} onClose={() => setConfirm(false)}>
          <div className="flex flex-col gap-3">
            <p className="text-sm">{t('cash.zConfirm', { number: report.day.number })}</p>
            {unsynced.length > 0 && (
              <label className="flex flex-col gap-1 text-sm font-medium">
                <span>
                  {t('sync.forceZ')} ({unsynced.join(', ')})
                </span>
                <input
                  className={inputCls}
                  value={forceReason}
                  placeholder={t('sync.forceZReason')}
                  onChange={(e) => setForceReason(e.target.value)}
                  data-testid="z-force-reason"
                />
              </label>
            )}
            <button
              type="button"
              className={`${dangerBtn} self-start`}
              disabled={
                closeDay.isPending || (unsynced.length > 0 && forceReason.trim().length < 3)
              }
              onClick={async () => {
                await closeDay
                  .mutateAsync(unsynced.length > 0 ? forceReason.trim() : undefined)
                  .catch(() => undefined);
                setConfirm(false);
              }}
              data-testid="z-confirm"
            >
              {t('cash.zConfirmButton')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ZList() {
  const { t } = useTranslation();
  const { both, locale } = useMoney();
  const errorText = useErrorText();
  const can = useCan();
  const { data: list } = useZReports();
  const reprint = useReprintZ();
  const verify = useVerifyZ();
  return (
    <div className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="z-list">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-base font-bold">{t('cash.zList')}</h4>
        {can('audit.verify') && (
          <button
            type="button"
            className={secondaryBtn}
            onClick={() => verify.mutate()}
            disabled={verify.isPending}
            data-testid="z-verify"
          >
            <ShieldCheck size={16} aria-hidden="true" />
            {t('cash.zVerify')}
          </button>
        )}
      </div>
      {verify.data && (
        <p
          role="status"
          className={`text-sm ${verify.data.ok ? 'text-success-ink' : 'text-danger-ink'}`}
          data-testid="z-verify-result"
        >
          {verify.data.ok
            ? t('cash.zVerifyOk', { count: verify.data.checked })
            : t('cash.zVerifyBroken', { number: verify.data.brokenAt?.number ?? '' })}
        </p>
      )}
      {!list?.length ? (
        <p className="text-sm text-muted">{t('cash.zNone')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((z) => (
            <li
              key={z.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sunken px-3 py-2 text-sm"
              data-testid={`z-${z.number}`}
            >
              <span className="flex flex-col">
                <strong>{t('cash.zNumber', { number: String(z.number).padStart(6, '0') })}</strong>
                <span className="text-muted">
                  {new Date(z.createdAt).toLocaleString(locale)} · {z.userName} ·{' '}
                  {both(z.report.sales.revenue)}
                </span>
                <span className="font-mono text-xs text-muted">{z.hash.slice(0, 16)}…</span>
              </span>
              <button type="button" className={secondaryBtn} onClick={() => reprint.mutate(z.id)}>
                <Printer size={16} aria-hidden="true" />
                {t('cash.reprint')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Message
        error={
          reprint.isError
            ? errorText(reprint.error)
            : verify.isError
              ? errorText(verify.error)
              : null
        }
      />
    </div>
  );
}

export function CashPage() {
  const { t } = useTranslation();
  const can = useCan();
  return (
    <div className="flex w-full max-w-5xl flex-col gap-4 text-left" data-testid="cash-page">
      <PageHeader title={t('nav.cashClose')} subtitle={t('cash.subtitle')} icon={Vault} />
      {can('payment.take') && <MyCash />}
      {can('report.view') && (
        <section className="flex flex-col gap-3" data-testid="day-section">
          <h3 className="text-lg font-bold">{t('cash.day')}</h3>
          <DayReport />
          <UploadCard />
          <ZList />
        </section>
      )}
    </div>
  );
}
