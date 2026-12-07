/**
 * E18 (règles 4, 5 et 9) — argent d'une réservation : prix de chaque nuit
 * (changement à la main avec motif), acomptes reçus et encaissement d'un
 * acompte. Tous les montants viennent du serveur.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEPOSIT_METHODS,
  formatMoney,
  parseMoneyInput,
  type BookingDetail,
  type DepositMethod,
  type Night,
  type Quote,
} from '@restokasa/shared';
import { useCan } from '../auth/store';
import { inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { useStayMutation } from './api';
import { toMoneyInput } from './ui';

type Cur = 'CDF' | 'USD';

function useMoney() {
  const { i18n } = useTranslation();
  return (amount: number, currency: Cur) => formatMoney(amount, currency, i18n.language);
}

const dayLabel = (date: string, locale: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

/** Prix du séjour proposé par le serveur avant d'enregistrer */
export function QuoteLine({
  quote,
  error,
  label,
}: {
  quote: Quote | undefined;
  error: string | null;
  /** Remplace le nombre de nuits (passage) */
  label?: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const [open, setOpen] = useState(false);
  if (error) return <p className="text-sm text-danger-ink sm:col-span-2">{error}</p>;
  if (!quote) return null;
  return (
    <div
      className="rounded-xl border border-line bg-surface px-3 py-2 sm:col-span-2"
      data-testid="booking-quote"
    >
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 text-left"
        onClick={() => setOpen(!open)}
      >
        <span className="text-sm text-muted">
          {t('stay.money.price')} · {label ?? t('stay.nights', { count: quote.nights.length })}
        </span>
        <strong data-testid="booking-quote-total">{money(quote.total, quote.currency)}</strong>
      </button>
      {open && (
        <ul className="mt-2 flex flex-col gap-0.5 text-sm">
          {quote.nights.map((n) => (
            <li key={n.date} className="flex justify-between gap-2">
              <span className="capitalize">{dayLabel(n.date, i18n.language)}</span>
              <span>
                <span className="mr-2 text-xs text-muted">
                  {t(`stay.money.source.${n.source}`)}
                </span>
                {money(n.price, n.currency)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BookingMoney({ detail }: { detail: BookingDetail }) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const can = useCan();
  const b = detail.booking;
  const open = b.status === 'confirmed' || b.status === 'checked_in';
  const rest = b.total - b.deposited;
  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-line p-3"
      data-testid="booking-money"
    >
      <div className="grid grid-cols-3 gap-2 text-sm">
        <span className="flex flex-col">
          <span className="text-muted">{t('stay.money.total')}</span>
          <strong data-testid="booking-total">{money(b.total, b.currency)}</strong>
        </span>
        <span className="flex flex-col">
          <span className="text-muted">{t('stay.money.deposited')}</span>
          <strong data-testid="booking-deposited">{money(b.deposited, b.currency)}</strong>
        </span>
        <span className="flex flex-col">
          <span className="text-muted">{t('stay.money.rest')}</span>
          <strong>{money(rest, b.currency)}</strong>
        </span>
      </div>
      <ul className="flex flex-col gap-1 text-sm">
        {detail.nights.map((n) => (
          <NightRow
            key={n.date}
            bookingId={b.id}
            night={n}
            editable={open && can('stay.price_override')}
          />
        ))}
      </ul>
      {detail.deposits.length > 0 && (
        <ul
          className="flex flex-col gap-0.5 border-t border-line pt-2 text-sm"
          data-testid="booking-deposits"
        >
          {detail.deposits.map((d) => (
            <li key={d.id} className="flex justify-between gap-2">
              <span>
                {t(`stay.money.kind.${d.kind}`)} · {d.number}
                {d.method ? ` · ${t(`pay.methods.${d.method}`)}` : ''}
                <span className="ml-1 text-xs text-muted">
                  {new Date(d.createdAt).toLocaleDateString(i18n.language)}
                </span>
              </span>
              <span className={d.kind === 'deposit' ? '' : 'text-muted'}>
                {d.kind === 'deposit' ? '' : '− '}
                {money(d.amount, d.currency)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {open && can('payment.take') && (
        <DepositForm bookingId={b.id} currency={b.currency} rest={rest} />
      )}
    </section>
  );
}

function NightRow({
  bookingId,
  night,
  editable,
}: {
  bookingId: string;
  night: Night;
  editable: boolean;
}) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const errorText = useErrorText();
  const { setNightPrice } = useStayMutation();
  const [edit, setEdit] = useState(false);
  const [value, setValue] = useState(toMoneyInput(night.price, night.currency));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const price = parseMoneyInput(value, night.currency);
  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="capitalize">{dayLabel(night.date, i18n.language)}</span>
        <span className="flex items-center gap-2">
          <span className="text-xs text-muted" title={night.reason ?? undefined}>
            {t(`stay.money.source.${night.source}`)}
          </span>
          <span data-testid={`night-price-${night.date}`}>
            {money(night.price, night.currency)}
          </span>
          {editable && !edit && (
            <button
              type="button"
              className="text-xs font-semibold text-primary-ink underline"
              data-testid={`night-edit-${night.date}`}
              onClick={() => setEdit(true)}
            >
              {t('stay.money.change')}
            </button>
          )}
        </span>
      </div>
      {edit && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${inputCls} max-w-32`}
            inputMode="decimal"
            aria-label={t('stay.money.newPrice')}
            data-testid="night-price-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <input
            className={`${inputCls} max-w-60`}
            placeholder={t('stay.money.reason')}
            aria-label={t('stay.money.reason')}
            data-testid="night-reason-input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <button
            type="button"
            className={primaryBtn}
            disabled={price === null || reason.trim().length < 3 || setNightPrice.isPending}
            data-testid="night-save"
            onClick={() =>
              price !== null &&
              setNightPrice.mutate(
                { id: bookingId, date: night.date, price, reason },
                {
                  onSuccess: (r) => r && setEdit(false),
                  onError: (err) => setError(errorText(err)),
                },
              )
            }
          >
            {t('catalog.save')}
          </button>
          <button type="button" className={secondaryBtn} onClick={() => setEdit(false)}>
            {t('stay.booking.keep')}
          </button>
          {error && <span className="text-sm text-danger-ink">{error}</span>}
        </div>
      )}
    </li>
  );
}

function DepositForm({
  bookingId,
  currency,
  rest,
}: {
  bookingId: string;
  currency: Cur;
  rest: number;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { addDeposit } = useStayMutation();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<DepositMethod>('cash');
  const [operator, setOperator] = useState<'mpesa' | 'airtel' | 'orange'>('mpesa');
  const [cur, setCur] = useState<Cur>(currency);
  const [amount, setAmount] = useState(rest > 0 ? toMoneyInput(rest, currency) : '');
  const [error, setError] = useState<string | null>(null);
  const minor = parseMoneyInput(amount, cur);
  if (!open) {
    return (
      <button
        type="button"
        className={`${secondaryBtn} self-start`}
        data-testid="deposit-open"
        onClick={() => setOpen(true)}
      >
        {t('stay.money.addDeposit')}
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-2" data-testid="deposit-form">
      <div className="flex flex-wrap gap-2">
        {DEPOSIT_METHODS.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={method === m}
            data-testid={`deposit-method-${m}`}
            onClick={() => setMethod(m)}
            className="min-h-10 rounded-xl border-2 border-line px-3 text-sm font-medium aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
          >
            {t(`pay.methods.${m}`)}
          </button>
        ))}
        {method === 'mobile_money' && (
          <select
            className={`${inputCls} max-w-40`}
            aria-label={t('stay.money.operator')}
            value={operator}
            onChange={(e) => setOperator(e.target.value as typeof operator)}
          >
            {(['mpesa', 'airtel', 'orange'] as const).map((o) => (
              <option key={o} value={o}>
                {t(`pay.operators.${o}`)}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={`${inputCls} max-w-40`}
          inputMode="decimal"
          aria-label={t('stay.money.amount')}
          data-testid="deposit-amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <select
          className={`${inputCls} max-w-28`}
          aria-label={t('stay.money.currency')}
          data-testid="deposit-currency"
          value={cur}
          onChange={(e) => setCur(e.target.value as Cur)}
        >
          <option value="USD">USD</option>
          <option value="CDF">CDF</option>
        </select>
        <button
          type="button"
          className={`${primaryBtn} min-h-12`}
          data-testid="deposit-submit"
          disabled={minor === null || minor <= 0 || addDeposit.isPending}
          onClick={() =>
            minor !== null &&
            addDeposit.mutate(
              {
                id: bookingId,
                body: {
                  method,
                  operator: method === 'mobile_money' ? operator : null,
                  currency: cur,
                  amount: minor,
                },
              },
              {
                onSuccess: (r) => {
                  if (r) {
                    setOpen(false);
                    setError(null);
                  }
                },
                onError: (err) => setError(errorText(err)),
              },
            )
          }
        >
          {t('stay.money.takeDeposit')}
        </button>
      </div>
      {cur !== currency && <p className="text-xs text-muted">{t('stay.money.convertHint')}</p>}
      {error && (
        <p role="alert" className="text-sm text-danger-ink" data-testid="deposit-error">
          {error}
        </p>
      )}
    </div>
  );
}
