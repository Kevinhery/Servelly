/**
 * E19 — note de chambre à la réception : lignes (nuits, extras, tickets
 * portés sur la chambre, corrections), solde par devise et au taux du jour,
 * règlements à plusieurs payeurs, départ et facture du séjour (A4).
 * Tous les montants viennent du serveur : l'écran n'additionne pas d'argent.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatMoney,
  parseMoneyInput,
  type Booking,
  type Folio,
  type FolioLine,
  type Planning,
} from '@restokasa/shared';
import { useCan } from '../auth/store';
import { Field, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { PrintSheet } from '../components/PrintSheet';
import { CustomerPicker } from '../payments/CheckoutDialog';
import { SheetHeader } from '../purchases/PurchasesPage';
import { useFolio, useFolioMutation, useGuest, useStaySettings } from './api';

type Cur = 'CDF' | 'USD';
type PayMethod = 'cash' | 'mobile_money' | 'card' | 'credit';
const PAY_METHODS: readonly PayMethod[] = ['cash', 'mobile_money', 'card', 'credit'];

const choiceCls =
  'min-h-12 rounded-xl border-2 border-line px-3 text-sm font-semibold aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary';

function useMoney() {
  const { i18n } = useTranslation();
  return (amount: number, currency: Cur) => formatMoney(amount, currency, i18n.language);
}

/** Libellé affiché d'une ligne (traduit pour les lignes automatiques) */
function useLineLabel() {
  const { t, i18n } = useTranslation();
  return (l: FolioLine, booking: Booking) => {
    if (l.kind === 'night') {
      return booking.kind === 'passage'
        ? t('stay.folio.passageLine', { start: booking.startTime, end: booking.endTime })
        : t('stay.folio.nightLine', {
            date: new Date(`${l.date ?? ''}T12:00:00Z`).toLocaleDateString(i18n.language, {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
              timeZone: 'UTC',
            }),
          });
    }
    if (l.kind === 'extra_hours') return t('stay.folio.extraHoursLine', { count: l.quantity });
    if (l.kind === 'tax') return t('stay.folio.taxLine', { count: l.quantity });
    if (l.kind === 'room_charge' && l.ticketNumber && l.amount > 0) {
      return t('stay.folio.roomChargeLine', { number: l.ticketNumber });
    }
    return l.label;
  };
}

export function FolioPanel({ booking, planning }: { booking: Booking; planning: Planning }) {
  const { t } = useTranslation();
  const can = useCan();
  const money = useMoney();
  const label = useLineLabel();
  const { data: folio } = useFolio(booking.id);
  const [departing, setDeparting] = useState(false);
  const [printInvoice, setPrintInvoice] = useState(false);
  if (!folio) return null;
  const open = folio.status === 'checked_in';
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line p-3" data-testid="folio">
      <h3 className="text-base font-semibold">{t('stay.folio.title')}</h3>
      <ul className="flex flex-col gap-1 text-sm" data-testid="folio-lines">
        {folio.lines.map((l) => (
          <LineRow
            key={l.id}
            line={l}
            text={label(l, booking)}
            bookingId={booking.id}
            canCorrect={open && can('folio.correct')}
          />
        ))}
        {folio.lines.length === 0 && <li className="text-muted">{t('stay.folio.empty')}</li>}
      </ul>
      {open && can('stay.book') && <ExtraForm bookingId={booking.id} currency={booking.currency} />}
      <Totals folio={folio} />
      {folio.payments.length > 0 && (
        <ul
          className="flex flex-col gap-0.5 border-t border-line pt-2 text-sm"
          data-testid="folio-payments"
        >
          {folio.payments.map((p) => (
            <li key={p.id} className="flex justify-between gap-2">
              <span>
                {p.method === 'deposit'
                  ? t('stay.folio.depositUsed')
                  : t(`pay.methods.${p.method}`)}
                {p.payerName ? ` · ${p.payerName}` : ''}
                {p.customerName ? ` · ${p.customerName}` : ''}
                <span className="ml-1 text-xs text-muted">{p.number}</span>
              </span>
              <span>
                {money(p.amount, p.currency)}
                {(p.changeCdf > 0 || p.changeUsd > 0) && (
                  <span className="ml-1 text-xs text-muted">
                    {t('stay.folio.change', {
                      amount: [
                        p.changeUsd > 0 ? money(p.changeUsd, 'USD') : '',
                        p.changeCdf > 0 ? money(p.changeCdf, 'CDF') : '',
                      ]
                        .filter(Boolean)
                        .join(' + '),
                    })}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {open && can('stay.book') && !departing && (
          <button
            type="button"
            className={`${primaryBtn} min-h-12`}
            data-testid="folio-departure"
            onClick={() => setDeparting(true)}
          >
            {t('stay.folio.departure')}
          </button>
        )}
        {folio.status === 'checked_out' && (
          <button
            type="button"
            className={secondaryBtn}
            data-testid="folio-invoice"
            onClick={() => setPrintInvoice(true)}
          >
            {t('stay.folio.printInvoice')}
          </button>
        )}
      </div>
      {departing && open && (
        <Departure
          folio={folio}
          bookingId={booking.id}
          onClose={() => setDeparting(false)}
          onDone={() => {
            setDeparting(false);
            setPrintInvoice(true);
          }}
        />
      )}
      {printInvoice && (
        <InvoiceSheet
          booking={booking}
          folio={folio}
          planning={planning}
          onDone={() => setPrintInvoice(false)}
        />
      )}
    </section>
  );
}

function LineRow({
  line,
  text,
  bookingId,
  canCorrect,
}: {
  line: FolioLine;
  text: string;
  bookingId: string;
  canCorrect: boolean;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const errorText = useErrorText();
  const { correct } = useFolioMutation(bookingId);
  const [edit, setEdit] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const minor = parseMoneyInput(amount, line.currency);
  return (
    <li className="flex flex-col gap-1" data-testid={`folio-line-${line.kind}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={line.pending ? 'italic text-muted' : ''}>
          {text}
          {line.quantity > 1 && line.kind === 'extra' && (
            <span className="ml-1 text-xs text-muted">
              {line.quantity} × {money(line.unitPrice, line.currency)}
            </span>
          )}
          {line.pending && <span className="ml-1 text-xs">({t('stay.folio.pending')})</span>}
          {line.reason && <span className="ml-1 text-xs text-muted">· {line.reason}</span>}
        </span>
        <span className="flex items-center gap-2">
          <span className={line.amount < 0 ? 'text-danger-ink' : ''}>
            {money(line.amount, line.currency)}
          </span>
          {canCorrect && line.correctable > 0 && !edit && (
            <button
              type="button"
              className="text-xs font-semibold text-primary-ink underline"
              data-testid="folio-correct"
              onClick={() => setEdit(true)}
            >
              {t('stay.folio.correct')}
            </button>
          )}
        </span>
      </div>
      {edit && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${inputCls} max-w-32`}
            inputMode="decimal"
            aria-label={t('stay.folio.correctAmount')}
            placeholder={t('stay.folio.correctAmount')}
            data-testid="folio-correct-amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <input
            className={`${inputCls} max-w-60`}
            aria-label={t('stay.money.reason')}
            placeholder={t('stay.money.reason')}
            data-testid="folio-correct-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <button
            type="button"
            className={primaryBtn}
            data-testid="folio-correct-save"
            disabled={minor === null || minor <= 0 || reason.trim().length < 3 || correct.isPending}
            onClick={() =>
              minor !== null &&
              correct.mutate(
                { lineId: line.id, amount: minor, reason },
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

function ExtraForm({ bookingId, currency }: { bookingId: string; currency: Cur }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { addExtra } = useFolioMutation(bookingId);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [price, setPrice] = useState('');
  const [cur, setCur] = useState<Cur>(currency);
  const [error, setError] = useState<string | null>(null);
  const minor = parseMoneyInput(price, cur);
  if (!open) {
    return (
      <button
        type="button"
        className={`${secondaryBtn} self-start`}
        data-testid="folio-extra-open"
        onClick={() => setOpen(true)}
      >
        {t('stay.folio.addExtra')}
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-2" data-testid="folio-extra-form">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('stay.folio.extraLabel')}>
          <input
            className={`${inputCls} min-w-48`}
            data-testid="folio-extra-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </Field>
        <Field label={t('stay.folio.quantity')}>
          <input
            type="number"
            min={1}
            className={`${inputCls} w-20`}
            data-testid="folio-extra-quantity"
            value={quantity}
            onChange={(e) => setQuantity(Math.max(1, Math.trunc(Number(e.target.value) || 1)))}
          />
        </Field>
        <Field label={t('stay.folio.unitPrice')}>
          <input
            className={`${inputCls} w-32`}
            inputMode="decimal"
            data-testid="folio-extra-price"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </Field>
        <Field label={t('stay.money.currency')}>
          <select
            className={`${inputCls} w-24`}
            data-testid="folio-extra-currency"
            value={cur}
            onChange={(e) => setCur(e.target.value as Cur)}
          >
            <option value="USD">USD</option>
            <option value="CDF">CDF</option>
          </select>
        </Field>
        <button
          type="button"
          className={`${primaryBtn} min-h-12`}
          data-testid="folio-extra-save"
          disabled={!label.trim() || minor === null || minor <= 0 || addExtra.isPending}
          onClick={() =>
            minor !== null &&
            addExtra.mutate(
              { label: label.trim(), quantity, unitPrice: minor, currency: cur },
              {
                onSuccess: (r) => {
                  if (!r) return;
                  setOpen(false);
                  setLabel('');
                  setPrice('');
                  setQuantity(1);
                  setError(null);
                },
                onError: (err) => setError(errorText(err)),
              },
            )
          }
        >
          {t('stay.folio.add')}
        </button>
        <button type="button" className={secondaryBtn} onClick={() => setOpen(false)}>
          {t('stay.booking.keep')}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}

function Totals({ folio }: { folio: Folio }) {
  const { t } = useTranslation();
  const money = useMoney();
  const both = (v: { CDF: number; USD: number }) =>
    [v.USD !== 0 ? money(v.USD, 'USD') : '', v.CDF !== 0 ? money(v.CDF, 'CDF') : '']
      .filter(Boolean)
      .join(' + ') || money(0, 'USD');
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-sunken p-3 text-sm">
      <div className="flex justify-between gap-2">
        <span>{t('stay.folio.charges')}</span>
        <strong data-testid="folio-charges">{both(folio.charges)}</strong>
      </div>
      {(folio.deposits.CDF !== 0 || folio.deposits.USD !== 0) && (
        <div className="flex justify-between gap-2">
          <span>{t('stay.folio.deposits')}</span>
          <span data-testid="folio-deposits">− {both(folio.deposits)}</span>
        </div>
      )}
      {folio.settled ? (
        <p className="font-semibold text-success-ink" data-testid="folio-settled">
          {t('stay.folio.settled')}
          {(folio.overpaid.CDF > 0 || folio.overpaid.USD > 0) &&
            ` · ${t('stay.folio.overpaid', { amount: money(folio.overpaid.CDF, 'CDF') })}`}
        </p>
      ) : (
        folio.remaining && (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-base font-semibold">{t('pay.remaining')}</span>
            <span className="text-lg font-bold" data-testid="folio-remaining">
              {money(folio.remaining.USD, 'USD')}
              <span className="mx-2 text-sm font-normal opacity-70">{t('pay.or')}</span>
              {money(folio.remaining.CDF, 'CDF')}
            </span>
          </div>
        )
      )}
    </div>
  );
}

/** Règle 7 — règlement d'un ou plusieurs payeurs, puis départ */
function Departure({
  folio,
  bookingId,
  onClose,
  onDone,
}: {
  folio: Folio;
  bookingId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { pay, checkOut } = useFolioMutation(bookingId);
  const [method, setMethod] = useState<PayMethod>('cash');
  const [currency, setCurrency] = useState<Cur>('USD');
  const [amount, setAmount] = useState('');
  const [operator, setOperator] = useState<'mpesa' | 'airtel' | 'orange'>('mpesa');
  const [reference, setReference] = useState('');
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [payerName, setPayerName] = useState('');
  const [changeCurrency, setChangeCurrency] = useState<Cur>('CDF');
  const [error, setError] = useState<string | null>(null);
  const minor = parseMoneyInput(amount, currency);
  const remaining = folio.remaining;
  const capped = method !== 'cash';
  const valid =
    minor !== null &&
    minor > 0 &&
    (!capped || !remaining || minor <= remaining[currency]) &&
    (method !== 'mobile_money' || reference.trim() !== '') &&
    (method !== 'credit' || customerId !== null);

  const submit = async () => {
    if (minor === null) return;
    setError(null);
    try {
      const r = await pay.mutateAsync({
        method,
        currency,
        amount: minor,
        changeCurrency,
        payerName: payerName.trim() || null,
        ...(method === 'mobile_money' ? { operator, reference: reference.trim() } : {}),
        ...((method === 'card' || method === 'credit') && reference.trim()
          ? { reference: reference.trim() }
          : {}),
        ...(method === 'credit' && customerId ? { customerId } : {}),
      });
      if (r) {
        setAmount('');
        setReference('');
        setPayerName('');
      }
    } catch (err) {
      setError(errorText(err));
    }
  };

  const leave = async () => {
    setError(null);
    try {
      const r = await checkOut.mutateAsync({ surplusCurrency: changeCurrency });
      if (r) onDone();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div
      className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-primary/5 p-3"
      data-testid="folio-departure-panel"
    >
      {!folio.settled && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PAY_METHODS.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={method === m}
                className={choiceCls}
                data-testid={`folio-method-${m}`}
                onClick={() => setMethod(m)}
              >
                {t(`pay.methods.${m}`)}
              </button>
            ))}
          </div>
          {method === 'mobile_money' && (
            <div className="flex flex-wrap gap-2">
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
              <input
                className={`${inputCls} max-w-60`}
                placeholder={t('pay.referenceRequired')}
                data-testid="folio-reference"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
          )}
          {method === 'credit' && <CustomerPicker value={customerId} onChange={setCustomerId} />}
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('stay.money.amount')}>
              <input
                className={`${inputCls} w-36`}
                inputMode="decimal"
                data-testid="folio-pay-amount"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <div className="flex gap-1">
              {(['USD', 'CDF'] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={currency === c}
                  className={choiceCls}
                  data-testid={`folio-pay-currency-${c}`}
                  onClick={() => setCurrency(c)}
                >
                  {c}
                </button>
              ))}
            </div>
            {remaining && (
              <button
                type="button"
                className={secondaryBtn}
                data-testid="folio-pay-all"
                onClick={() =>
                  setAmount(
                    currency === 'CDF'
                      ? String(remaining.CDF)
                      : `${Math.floor(remaining.USD / 100)},${String(remaining.USD % 100).padStart(2, '0')}`,
                  )
                }
              >
                {t('stay.folio.payAll')}
              </button>
            )}
            <Field label={t('stay.folio.payer')}>
              <input
                className={`${inputCls} w-48`}
                data-testid="folio-payer"
                value={payerName}
                onChange={(e) => setPayerName(e.target.value)}
              />
            </Field>
          </div>
        </>
      )}
      {(method === 'cash' || folio.settled) && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{t(folio.settled ? 'stay.folio.surplusIn' : 'pay.changeIn')}</span>
          {(['CDF', 'USD'] as const).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={changeCurrency === c}
              className={choiceCls}
              onClick={() => setChangeCurrency(c)}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-danger-ink" data-testid="folio-error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!folio.settled && (
          <button
            type="button"
            className={`${primaryBtn} min-h-12`}
            data-testid="folio-pay"
            disabled={!valid || pay.isPending}
            onClick={() => void submit()}
          >
            {t('pay.open')}
          </button>
        )}
        <button
          type="button"
          className={`${folio.settled ? primaryBtn : secondaryBtn} min-h-12`}
          data-testid="folio-check-out"
          disabled={!folio.settled || checkOut.isPending}
          onClick={() => void leave()}
        >
          {t('stay.folio.confirmDeparture')}
        </button>
        <button type="button" className={secondaryBtn} onClick={onClose}>
          {t('stay.booking.keep')}
        </button>
      </div>
    </div>
  );
}

/** Règle 7 — facture du séjour (page A4) */
function InvoiceSheet({
  booking,
  folio,
  planning,
  onDone,
}: {
  booking: Booking;
  folio: Folio;
  planning: Planning;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const label = useLineLabel();
  const { data: guest } = useGuest(booking.guestId);
  const { data: settings } = useStaySettings();
  const room = planning.rooms.find((r) => r.id === booking.roomId);
  const day = (d: string) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  const both = (v: { CDF: number; USD: number }) =>
    [v.USD !== 0 ? money(v.USD, 'USD') : '', v.CDF !== 0 ? money(v.CDF, 'CDF') : '']
      .filter(Boolean)
      .join(' + ') || money(0, 'USD');
  return (
    <PrintSheet onDone={onDone}>
      <SheetHeader title={t('stay.folio.invoice')}>
        {/* E13 — numéro de facture continu (même série que les tickets) */}
        {folio.invoice && <div data-testid="invoice-number">{folio.invoice.number}</div>}
        <div>{booking.number}</div>
        <div>
          {(folio.invoice ? new Date(folio.invoice.issuedAt) : new Date()).toLocaleDateString(
            i18n.language,
          )}
        </div>
      </SheetHeader>
      <p>
        <strong>{guest?.name ?? booking.guestName}</strong>
        {guest?.company ? ` · ${guest.company}` : ''}
        <br />
        {t('stay.police.room')} {room?.number ?? ''} · {day(booking.arrival)} →{' '}
        {day(booking.departure)}
      </p>
      <table style={{ marginTop: '6mm' }}>
        <tbody>
          {folio.lines
            .filter((l) => !l.pending)
            .map((l) => (
              <tr key={l.id}>
                <td>{label(l, booking)}</td>
                <td style={{ textAlign: 'right' }}>
                  {l.quantity > 1 ? `${l.quantity} × ${money(l.unitPrice, l.currency)}` : ''}
                </td>
                <td style={{ textAlign: 'right' }}>{money(l.amount, l.currency)}</td>
              </tr>
            ))}
          <tr>
            <td colSpan={2}>
              <strong>{t('stay.folio.charges')}</strong>
            </td>
            <td style={{ textAlign: 'right' }}>
              <strong>{both(folio.charges)}</strong>
            </td>
          </tr>
          {folio.payments.map((p) => (
            <tr key={p.id}>
              <td colSpan={2}>
                {p.method === 'deposit'
                  ? t('stay.folio.depositUsed')
                  : t(`pay.methods.${p.method}`)}
                {p.payerName ? ` · ${p.payerName}` : ''} · {p.number}
              </td>
              <td style={{ textAlign: 'right' }}>{money(p.amount, p.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {folio.invoice && (
        <table style={{ marginTop: '4mm' }} data-testid="invoice-taxes">
          <tbody>
            {folio.invoice.taxes.flatMap((c) => [
              <tr key={`${c.currency}-ht`}>
                <td>{t('fiscalInvoice.ht', { currency: c.currency })}</td>
                <td style={{ textAlign: 'right' }}>{money(c.ht, c.currency)}</td>
              </tr>,
              ...c.rates
                .filter((r) => r.rateBp > 0)
                .map((r) => (
                  <tr key={`${c.currency}-${r.rateBp}`}>
                    <td>
                      {t('fiscalInvoice.vat', {
                        rate: (r.rateBp / 100).toLocaleString(i18n.language),
                        currency: c.currency,
                      })}
                    </td>
                    <td style={{ textAlign: 'right' }}>{money(r.vat, c.currency)}</td>
                  </tr>
                )),
            ])}
          </tbody>
        </table>
      )}
      <p style={{ marginTop: '6mm' }}>
        <strong>{folio.settled ? t('stay.folio.settled') : t('pay.remaining')}</strong>
        {folio.rateScaled !== null &&
          ` · ${t('pay.rate', { rate: (folio.rateScaled / 10_000).toLocaleString(i18n.language) })}`}
      </p>
      {folio.invoice && (
        <p style={{ marginTop: '4mm', fontSize: '9pt' }} data-testid="invoice-fiscal">
          {folio.invoice.simulated && <strong>{t('fiscalInvoice.simulation')} · </strong>}
          {folio.invoice.fiscalCode
            ? t('fiscalInvoice.code', {
                code: folio.invoice.fiscalCode,
                device: folio.invoice.fiscalDevice ?? '',
              })
            : t('fiscalInvoice.pending')}
        </p>
      )}
      {settings?.invoiceNotes && (
        <p style={{ marginTop: '10mm', whiteSpace: 'pre-line', fontSize: '9pt' }}>
          {settings.invoiceNotes}
        </p>
      )}
    </PrintSheet>
  );
}
