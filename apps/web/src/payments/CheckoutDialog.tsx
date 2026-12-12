import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatMoney,
  MM_OPERATORS,
  parseMoneyInput,
  PAYMENT_METHOD_VALUES,
  type Checkout,
  type TicketDetail,
} from '@restokasa/shared';
import { useCan } from '../auth/store';
import { Modal, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { formatTotals } from '../sales/OrderScreen';
import { useAddPayment, useCheckout, useCreateCustomer, useCustomers } from './api';
import { useInHouse } from '../stay/api';
import { formatRate } from './format';

type Method = (typeof PAYMENT_METHOD_VALUES)[number];
type Cur = 'CDF' | 'USD';

const choiceBtn =
  'min-h-14 rounded-xl border-2 border-line px-4 text-base font-semibold aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary';

/** Coupures proposées en un toucher (s'ajoutent au montant saisi) */
const NOTES: Record<Cur, number[]> = {
  CDF: [500, 1000, 5000, 10000, 20000],
  USD: [100, 500, 1000, 2000, 5000, 10000],
};

/**
 * Écran d'encaissement (F3.1 → F3.6) : reste à payer dans les deux devises,
 * paiements successifs de tout mode, rendu dans la devise choisie.
 */
export function CheckoutDialog({
  ticket,
  title,
  onClose,
  onDone,
}: {
  ticket: TicketDetail;
  title: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  // Toujours des montants frais : le cache peut dater d'avant le dernier article ajouté
  const [openedAt] = useState(() => Date.now());
  const { data: c, dataUpdatedAt, refetch } = useCheckout(ticket.id);
  useEffect(() => {
    void refetch();
  }, [refetch]);
  if (!c || dataUpdatedAt < openedAt) return null;
  return (
    <Modal title={t('pay.title', { name: title })} onClose={c.settled ? onDone : onClose}>
      <div className="flex flex-col gap-4" data-testid="checkout">
        <Summary c={c} locale={locale} />
        {c.settled ? (
          <Settled c={c} locale={locale} onDone={onDone} />
        ) : (
          <PaymentForm c={c} ticketId={ticket.id} />
        )}
        <PaymentList c={c} locale={locale} />
      </div>
    </Modal>
  );
}

function Summary({ c, locale }: { c: Checkout; locale: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1 rounded-2xl bg-surface p-4">
      <div className="flex justify-between text-base">
        <span>{t('order.total')}</span>
        <strong data-testid="pay-due">{formatTotals(c.due, locale)}</strong>
      </div>
      {c.rateScaled !== null && (
        <p className="text-base opacity-70" data-testid="pay-rate">
          {t('pay.rate', { rate: formatRate(c.rateScaled, locale) })}
        </p>
      )}
      {!c.settled && (
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-lg font-semibold">{t('pay.remaining')}</span>
          <span className="text-2xl font-bold" data-testid="pay-remaining">
            {formatMoney(c.remaining.CDF, 'CDF', locale)}
            <span className="mx-2 text-lg font-normal opacity-70">{t('pay.or')}</span>
            {formatMoney(c.remaining.USD, 'USD', locale)}
          </span>
        </div>
      )}
    </div>
  );
}

function PaymentForm({ c, ticketId }: { c: Checkout; ticketId: string }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const errorText = useErrorText();
  const add = useAddPayment(ticketId);
  const [method, setMethod] = useState<Method>('cash');
  const [currency, setCurrency] = useState<Cur>('CDF');
  const [amount, setAmount] = useState('');
  const [operator, setOperator] = useState<(typeof MM_OPERATORS)[number] | null>(null);
  const [reference, setReference] = useState('');
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [bookingId, setBookingId] = useState<string | null>(null);
  // E19 (règle 5) — « porter sur la chambre » : seulement s'il y a des clients présents
  const can = useCan();
  const { data: inHouse = [] } = useInHouse(can('payment.room'));
  const methods = PAYMENT_METHOD_VALUES.filter((m) => m !== 'room' || inHouse.length > 0);
  const [changeCurrency, setChangeCurrency] = useState<Cur>('CDF');
  const [error, setError] = useState<string | null>(null);
  const minor = parseMoneyInput(amount, currency);
  const capped = !['cash', 'voucher'].includes(method);
  const nothingDue = c.remaining.CDF === 0;
  const valid =
    minor !== null &&
    (minor > 0 || nothingDue) &&
    (!capped || minor <= c.remaining[currency]) &&
    (method !== 'mobile_money' || (operator !== null && reference.trim() !== '')) &&
    (method !== 'credit' || customerId !== null) &&
    (method !== 'room' || bookingId !== null);

  const setMinor = (v: number) => setAmount(formatPlain(v, currency));

  const submit = async () => {
    if (minor === null) return;
    setError(null);
    try {
      const res = await add.mutateAsync({
        method,
        currency,
        amount: minor,
        changeCurrency,
        ...(method === 'mobile_money' && operator ? { operator } : {}),
        ...(reference.trim() && method !== 'cash' && method !== 'credit' && method !== 'room'
          ? { reference: reference.trim() }
          : {}),
        ...(method === 'credit' && customerId ? { customerId } : {}),
        ...(method === 'room' && bookingId ? { bookingId } : {}),
      });
      if (res) {
        setAmount('');
        setReference('');
      }
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-3 gap-2">
        {methods.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={method === m}
            className={choiceBtn}
            onClick={() => setMethod(m)}
            data-testid={`pay-method-${m}`}
          >
            {t(`pay.methods.${m}`)}
          </button>
        ))}
      </div>

      {method === 'mobile_money' && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            {MM_OPERATORS.map((o) => (
              <button
                key={o}
                type="button"
                aria-pressed={operator === o}
                className={choiceBtn}
                onClick={() => setOperator(o)}
                data-testid={`pay-operator-${o}`}
              >
                {t(`pay.operators.${o}`)}
              </button>
            ))}
          </div>
        </div>
      )}
      {method !== 'cash' && method !== 'credit' && method !== 'room' && (
        <input
          className={inputCls}
          placeholder={t(method === 'mobile_money' ? 'pay.referenceRequired' : 'pay.reference')}
          value={reference}
          maxLength={60}
          onChange={(e) => setReference(e.target.value)}
          data-testid="pay-reference"
        />
      )}
      {method === 'credit' && <CustomerPicker value={customerId} onChange={setCustomerId} />}
      {method === 'room' && (
        <div className="flex flex-wrap gap-2" data-testid="pay-rooms">
          {inHouse.map((r) => (
            <button
              key={r.bookingId}
              type="button"
              aria-pressed={bookingId === r.bookingId}
              className={`${choiceBtn} text-left`}
              onClick={() => setBookingId(r.bookingId)}
              data-testid={`pay-room-${r.roomNumber}`}
            >
              {t('pay.roomNumber', { number: r.roomNumber })}
              <span className="block text-sm font-normal">{r.guestName}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(['CDF', 'USD'] as const).map((cur) => (
          <button
            key={cur}
            type="button"
            aria-pressed={currency === cur}
            className={choiceBtn}
            onClick={() => {
              setCurrency(cur);
              setAmount('');
            }}
            data-testid={`pay-currency-${cur}`}
          >
            {cur === 'CDF' ? 'FC' : '$'}
          </button>
        ))}
        <input
          className={`${inputCls} w-44 text-xl`}
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          data-testid="pay-amount"
        />
        <button
          type="button"
          className={secondaryBtn}
          onClick={() => setMinor(c.remaining[currency])}
          data-testid="pay-exact"
        >
          {t('pay.exact')}
        </button>
      </div>
      {method === 'cash' && (
        <div className="flex flex-wrap gap-2">
          {NOTES[currency].map((n) => (
            <button
              key={n}
              type="button"
              className="min-h-12 rounded-xl bg-primary px-4 text-base font-semibold text-on-primary hover:bg-primary-hover active:scale-95"
              onClick={() => setMinor((minor ?? 0) + n)}
              data-testid={`pay-note-${currency}-${n}`}
            >
              + {formatMoney(n, currency, locale)}
            </button>
          ))}
        </div>
      )}
      {method === 'cash' && (
        <div className="flex items-center gap-2 text-base">
          <span>{t('pay.changeIn')}</span>
          {(['CDF', 'USD'] as const).map((cur) => (
            <button
              key={cur}
              type="button"
              aria-pressed={changeCurrency === cur}
              className={choiceBtn}
              onClick={() => setChangeCurrency(cur)}
              data-testid={`pay-change-${cur}`}
            >
              {cur === 'CDF' ? 'FC' : '$'}
            </button>
          ))}
        </div>
      )}
      {capped && minor !== null && minor > c.remaining[currency] && (
        <p className="text-base text-accent-ink">{t('pay.noChangeHint')}</p>
      )}
      {error && (
        <p role="alert" className="text-base text-danger-ink">
          {error}
        </p>
      )}
      {/* Toujours visible en bas de la fenêtre, même sur un petit écran */}
      <div className="sv-modal-actions flex">
        <button
          type="button"
          className={`${primaryBtn} min-h-16 flex-1 text-lg`}
          disabled={!valid || add.isPending}
          onClick={() => void submit()}
          data-testid="pay-submit"
        >
          {minor !== null && minor > 0
            ? t('pay.submit', { amount: formatMoney(minor, currency, locale) })
            : t('pay.submitZero')}
        </button>
      </div>
    </div>
  );
}

/** Montant saisi sans séparateur de milliers (« 26500 » ou « 9,30 ») */
function formatPlain(minor: number, currency: Cur): string {
  if (currency === 'CDF') return String(minor);
  return `${Math.floor(minor / 100)},${String(minor % 100).padStart(2, '0')}`;
}

export function CustomerPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const { data: customers = [] } = useCustomers();
  const create = useCreateCustomer();
  const errorText = useErrorText();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [limit, setLimit] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {customers.map((cu) => (
          <button
            key={cu.id}
            type="button"
            aria-pressed={value === cu.id}
            className={`${choiceBtn} text-left`}
            onClick={() => onChange(cu.id)}
            data-testid={`pay-customer-${cu.name}`}
          >
            {cu.name}
            <span className="block text-sm font-normal">
              {t('pay.debt', {
                debt: formatTotals(cu.debt, i18n.language),
                limit: formatMoney(cu.creditLimitCdf, 'CDF', i18n.language),
              })}
            </span>
          </button>
        ))}
        {customers.length === 0 && <p className="opacity-70">{t('pay.noCustomer')}</p>}
      </div>
      {can('customer.manage') && !adding && (
        <button
          type="button"
          className={secondaryBtn}
          onClick={() => setAdding(true)}
          data-testid="customer-new"
        >
          + {t('pay.newCustomer')}
        </button>
      )}
      {adding && (
        <div className="flex flex-col gap-2 rounded-xl border border-line p-3">
          <input
            className={inputCls}
            placeholder={t('pay.customerName')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-testid="customer-name"
          />
          <input
            className={inputCls}
            placeholder={t('pay.customerPhone')}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <input
            className={inputCls}
            inputMode="numeric"
            placeholder={t('pay.customerLimit')}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            data-testid="customer-limit"
          />
          {error && (
            <p role="alert" className="text-danger-ink">
              {error}
            </p>
          )}
          <button
            type="button"
            className={primaryBtn}
            disabled={!name.trim()}
            data-testid="customer-save"
            onClick={() =>
              create.mutate(
                {
                  name: name.trim(),
                  phone: phone.trim() || null,
                  creditLimitCdf: parseMoneyInput(limit || '0', 'CDF') ?? 0,
                },
                {
                  onSuccess: (cu) => {
                    if (!cu) return;
                    onChange(cu.id);
                    setAdding(false);
                  },
                  onError: (err) => setError(errorText(err)),
                },
              )
            }
          >
            {t('pay.saveCustomer')}
          </button>
        </div>
      )}
    </div>
  );
}

function Settled({ c, locale, onDone }: { c: Checkout; locale: string; onDone: () => void }) {
  const { t } = useTranslation();
  const change = c.lastChange.CDF > 0 || c.lastChange.USD > 0;
  const excess = c.payments.at(-1)?.voucherExcess ?? 0;
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-2xl bg-success p-6 text-white"
      data-testid="pay-settled"
    >
      <p className="text-2xl font-bold">{t('pay.paid')}</p>
      {change && (
        <p className="text-3xl font-bold" data-testid="pay-change">
          {t('pay.giveBack', { amount: formatTotals(c.lastChange, locale) })}
        </p>
      )}
      {excess > 0 && (
        <p className="text-base">
          {t('pay.voucherExcess', {
            amount: formatMoney(excess, c.payments.at(-1)?.currency ?? 'CDF', locale),
          })}
        </p>
      )}
      <button
        type="button"
        className="min-h-16 rounded-2xl bg-surface px-8 text-lg font-bold text-success-ink"
        onClick={onDone}
        data-testid="pay-done"
      >
        {t('pay.done')}
      </button>
    </div>
  );
}

function PaymentList({ c, locale }: { c: Checkout; locale: string }) {
  const { t } = useTranslation();
  if (c.payments.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 text-base" data-testid="pay-list">
      {c.payments.map((p) => (
        <li key={p.id} className="flex justify-between border-b border-line py-1">
          <span>
            {p.creditNoteId ? t('pay.refund') : t(`pay.methods.${p.method}`)}
            {p.operator && ` · ${t(`pay.operators.${p.operator}`)}`}
            {p.reference && ` · ${p.reference}`}
          </span>
          <span>{formatMoney(p.amount, p.currency, locale)}</span>
        </li>
      ))}
    </ul>
  );
}
