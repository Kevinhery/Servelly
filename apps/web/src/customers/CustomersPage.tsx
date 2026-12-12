/**
 * E9 — clients : fiche (société, NIF), ardoise, règlement à la caisse,
 * relevé de compte imprimable et historique (règles 7 à 10).
 * Conversions, arrondis et soldes calculés par le serveur.
 */
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SETTLEMENT_METHODS,
  formatMoney,
  parseMoneyInput,
  type Customer,
  type CustomerSettlement,
  type CustomerStatement,
  type SettlementMethod,
} from '@restokasa/shared';
import { useCan } from '../auth/store';
import {
  Field,
  Modal,
  cardCls,
  inputCls,
  primaryBtn,
  secondaryBtn,
  useErrorText,
} from '../catalog/ui';
import { Plus, Printer, Users } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { PrintSheet } from '../components/PrintSheet';
import { useCustomers } from '../payments/api';
import { SheetHeader } from '../purchases/PurchasesPage';
import { useCustomerMutation, useHistory, useSettlementQuote, useStatement } from './api';

type Cur = 'CDF' | 'USD';
type PerCurrency = { CDF: number; USD: number };

function useMoney() {
  const { i18n } = useTranslation();
  const one = (amount: number, currency: Cur) => formatMoney(amount, currency, i18n.language);
  const both = (v: PerCurrency) => `${one(v.CDF, 'CDF')} · ${one(v.USD, 'USD')}`;
  return { one, both };
}

const hasDebt = (d: PerCurrency) => d.CDF > 0 || d.USD > 0;

export function CustomersPage() {
  const { t } = useTranslation();
  const { both } = useMoney();
  const { data: customers } = useCustomers();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const q = search.trim().toLowerCase();
  const list = (customers ?? []).filter(
    (c) => !q || [c.name, c.company, c.phone, c.nif].some((v) => v?.toLowerCase().includes(q)),
  );
  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left" data-testid="customers-page">
      <PageHeader title={t('customers.title')} subtitle={t('customers.subtitle')} icon={Users} />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryBtn}
          onClick={() => setOpen('new')}
          data-testid="customer-new"
        >
          <Plus size={16} aria-hidden="true" />
          {t('customers.new')}
        </button>
        <input
          className={`${inputCls} max-w-sm`}
          placeholder={t('customers.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {!customers ? (
        <p className="text-sm text-muted">{t('catalog.loading')}</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted">{t('customers.none')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className={`${cardCls} flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left`}
                onClick={() => setOpen(c.id)}
                data-testid={`customer-${c.name}`}
              >
                <span className="flex flex-col">
                  <strong className="text-sm">{c.name}</strong>
                  <span className="text-xs text-muted">
                    {[c.company, c.phone].filter(Boolean).join(' · ') || '—'}
                  </span>
                </span>
                <span
                  className={`text-sm tabular-nums ${hasDebt(c.debt) ? 'font-bold text-danger-ink' : 'text-muted'}`}
                  data-testid={`customer-debt-${c.name}`}
                >
                  {hasDebt(c.debt)
                    ? t('customers.owes', { amount: both(c.debt) })
                    : t('customers.noDebt')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open === 'new' && (
        <Modal title={t('customers.new')} onClose={() => setOpen(null)}>
          <CustomerForm customer={null} onDone={() => setOpen(null)} />
        </Modal>
      )}
      {open && open !== 'new' && (
        <CustomerDialog
          customer={customers?.find((c) => c.id === open) ?? null}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function CustomerForm({ customer, onDone }: { customer: Customer | null; onDone: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { save } = useCustomerMutation();
  const [form, setForm] = useState({
    name: customer?.name ?? '',
    company: customer?.company ?? '',
    nif: customer?.nif ?? '',
    phone: customer?.phone ?? '',
    note: customer?.note ?? '',
    limit: customer ? String(customer.creditLimitCdf) : '0',
  });
  const [error, setError] = useState<string | null>(null);
  const limit = parseMoneyInput(form.limit || '0', 'CDF');
  const valid = form.name.trim() && limit !== null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setError(null);
    const clean = (v: string) => v.trim() || null;
    try {
      const res = await save.mutateAsync({
        ...(customer ? { id: customer.id } : {}),
        body: {
          name: form.name.trim(),
          company: clean(form.company),
          nif: clean(form.nif),
          phone: clean(form.phone),
          note: clean(form.note),
          creditLimitCdf: limit ?? 0,
        },
      });
      if (res) onDone();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const field = (key: keyof typeof form, label: string, numeric = false) => (
    <Field label={label}>
      <input
        className={inputCls}
        inputMode={numeric ? 'numeric' : undefined}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        data-testid={`customer-${key}`}
      />
    </Field>
  );
  return (
    <form className="flex flex-col gap-3" onSubmit={submit} data-testid="customer-form">
      {field('name', t('catalog.name'))}
      <div className="grid gap-3 sm:grid-cols-2">
        {field('company', t('customers.company'))}
        {field('nif', t('customers.nif'))}
        {field('phone', t('customers.phone'))}
        {field('limit', t('customers.creditLimit'), true)}
      </div>
      {field('note', t('customers.note'))}
      {error && (
        <p role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className={primaryBtn}
          disabled={!valid || save.isPending}
          data-testid="customer-save"
        >
          {t('catalog.save')}
        </button>
      </div>
    </form>
  );
}

function CustomerDialog({ customer, onClose }: { customer: Customer | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { both } = useMoney();
  const can = useCan();
  const [section, setSection] = useState<'account' | 'history' | 'details'>('account');
  const [settling, setSettling] = useState(false);
  if (!customer) return null;
  return (
    <Modal title={customer.name} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="text-base font-semibold" data-testid="customer-dialog-debt">
          {hasDebt(customer.debt)
            ? t('customers.owes', { amount: both(customer.debt) })
            : t('customers.noDebt')}
        </p>
        {can('payment.take') && hasDebt(customer.debt) && (
          <button
            type="button"
            className={`${primaryBtn} min-h-12 self-start`}
            onClick={() => setSettling(true)}
            data-testid="customer-settle"
          >
            {t('customers.settle')}
          </button>
        )}
        <div className="flex flex-wrap gap-2">
          {(['account', 'history', 'details'] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={section === s}
              className={`${secondaryBtn} aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary`}
              onClick={() => setSection(s)}
              data-testid={`customer-section-${s}`}
            >
              {t(`customers.sections.${s}`)}
            </button>
          ))}
        </div>
        {section === 'account' && <StatementView customer={customer} />}
        {section === 'history' && <HistoryView customer={customer} />}
        {section === 'details' && (
          <CustomerForm customer={customer} onDone={() => setSection('account')} />
        )}
      </div>
      {settling && <SettleDialog customer={customer} onClose={() => setSettling(false)} />}
    </Modal>
  );
}

// ——— Règle 8 : règlement à la caisse ———

export function SettleDialog({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const { t } = useTranslation();
  const { one, both } = useMoney();
  const errorText = useErrorText();
  const { settle } = useCustomerMutation();
  const { data: quote } = useSettlementQuote(customer.id);
  const debtCurrencies = (['CDF', 'USD'] as const).filter((c) => customer.debt[c] > 0);
  const [debtCurrency, setDebtCurrency] = useState<Cur>(debtCurrencies[0] ?? 'CDF');
  const [method, setMethod] = useState<SettlementMethod>('cash');
  const [operator, setOperator] = useState<'mpesa' | 'airtel' | 'orange'>('mpesa');
  const [currency, setCurrency] = useState<Cur>(debtCurrencies[0] ?? 'CDF');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CustomerSettlement | null>(null);
  const minor = parseMoneyInput(amount, currency);
  const full = quote?.toSettle[debtCurrency][currency] ?? null;
  const valid = minor !== null && minor > 0 && (method !== 'mobile_money' || reference.trim());
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setError(null);
    try {
      const res = await settle.mutateAsync({
        id: customer.id,
        body: {
          debtCurrency,
          method,
          operator: method === 'mobile_money' ? operator : null,
          currency,
          amount: minor as number,
          reference: reference.trim() || null,
        },
      });
      if (res) setDone(res);
    } catch (err) {
      setError(errorText(err));
    }
  };
  if (done) {
    return (
      <Modal title={done.number} onClose={onClose}>
        <div className="flex flex-col gap-3" data-testid="settlement-done">
          <p className="text-base text-success-ink">
            {t('customers.settled', { amount: one(done.amount, done.currency) })}
          </p>
          <p className="text-sm">{t('customers.remaining', { amount: both(done.debtAfter) })}</p>
          {!done.printed && <p className="text-xs text-muted">{t('customers.noReceiptPrinter')}</p>}
          <button type="button" className={primaryBtn} onClick={onClose}>
            {t('catalog.close')}
          </button>
        </div>
      </Modal>
    );
  }
  const fmtInput = (v: number, c: Cur) => (c === 'USD' ? (v / 100).toFixed(2) : String(v));
  return (
    <Modal title={t('customers.settleTitle', { name: customer.name })} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="settle-form">
        <Field label={t('customers.debtToSettle')}>
          <select
            className={inputCls}
            value={debtCurrency}
            onChange={(e) => setDebtCurrency(e.target.value as Cur)}
            data-testid="settle-debt-currency"
          >
            {debtCurrencies.map((c) => (
              <option key={c} value={c}>
                {one(customer.debt[c], c)}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={t('customers.method')}>
            <select
              className={inputCls}
              value={method}
              onChange={(e) => setMethod(e.target.value as SettlementMethod)}
              data-testid="settle-method"
            >
              {SETTLEMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`pay.methods.${m}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('customers.paidIn')}>
            <select
              className={inputCls}
              value={currency}
              onChange={(e) => setCurrency(e.target.value as Cur)}
              data-testid="settle-currency"
            >
              <option value="CDF">CDF</option>
              <option value="USD">USD</option>
            </select>
          </Field>
        </div>
        {method === 'mobile_money' && (
          <Field label={t('customers.operator')}>
            <select
              className={inputCls}
              value={operator}
              onChange={(e) => setOperator(e.target.value as typeof operator)}
            >
              {(['mpesa', 'airtel', 'orange'] as const).map((o) => (
                <option key={o} value={o}>
                  {t(`pay.operators.${o}`)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t('customers.amountGiven')}>
          <div className="flex gap-2">
            <input
              className={inputCls}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              data-testid="settle-amount"
            />
            {full !== null && full > 0 && (
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => setAmount(fmtInput(full, currency))}
                data-testid="settle-all"
              >
                {t('customers.settleAll', { amount: one(full, currency) })}
              </button>
            )}
          </div>
        </Field>
        {currency !== debtCurrency && (
          <p className="text-xs text-muted">{t('customers.rateHint')}</p>
        )}
        {full === null && currency !== debtCurrency && (
          <p className="text-xs text-warning-ink">{t('errors.rateRequired')}</p>
        )}
        {method !== 'cash' && (
          <Field label={t('customers.reference')}>
            <input
              className={inputCls}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              data-testid="settle-reference"
            />
          </Field>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger-ink">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className={`${primaryBtn} min-h-12`}
            disabled={!valid || settle.isPending}
            data-testid="settle-save"
          >
            {t('customers.confirmSettle')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ——— Règle 9 : relevé de compte ———

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function StatementView({ customer }: { customer: Customer }) {
  const { t, i18n } = useTranslation();
  const { one, both } = useMoney();
  const errorText = useErrorText();
  const now = new Date();
  const [from, setFrom] = useState(iso(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [to, setTo] = useState(iso(now));
  const { data: s } = useStatement(customer.id, from, to);
  const { printStatement } = useCustomerMutation();
  const [a4, setA4] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3" data-testid="customer-statement">
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('customers.from')}>
          <input
            type="date"
            className={inputCls}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
        <Field label={t('customers.to')}>
          <input
            type="date"
            className={inputCls}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
      </div>
      {s && (
        <>
          <div className="flex justify-between text-sm font-semibold">
            <span>{t('customers.opening')}</span>
            <span className="tabular-nums">{both(s.opening)}</span>
          </div>
          <ul className="flex flex-col text-sm">
            {s.lines.length === 0 && <li className="text-muted">{t('customers.noMovement')}</li>}
            {s.lines.map((l, i) => (
              <li
                key={i}
                className="flex flex-wrap justify-between gap-2 border-b border-line py-1"
              >
                <span>
                  {new Date(l.at).toLocaleDateString(i18n.language)} ·{' '}
                  {t(`customers.kinds.${l.kind}`)}
                  {l.reference ? ` ${l.reference}` : ''}
                </span>
                <span className="tabular-nums">
                  {one(l.amount, l.currency)}
                  <span className="text-muted"> → {one(l.balance, l.currency)}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="flex justify-between text-sm font-bold" data-testid="statement-closing">
            <span>{t('customers.closing')}</span>
            <span className="tabular-nums">{both(s.closing)}</span>
          </div>
          {s.closingInCdf !== null && (
            <p className="text-xs text-muted">
              {t('customers.inCdf', { amount: one(s.closingInCdf, 'CDF') })}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={secondaryBtn}
              onClick={async () => {
                setMsg(null);
                try {
                  await printStatement.mutateAsync({ id: customer.id, from, to });
                  setMsg(t('customers.printed'));
                } catch (err) {
                  setMsg(errorText(err));
                }
              }}
            >
              <Printer size={16} aria-hidden="true" />
              {t('purchases.printTicket')}
            </button>
            <button
              type="button"
              className={secondaryBtn}
              onClick={() => setA4(true)}
              data-testid="statement-a4"
            >
              <Printer size={16} aria-hidden="true" />
              {t('purchases.printA4')}
            </button>
          </div>
          {msg && <p className="text-sm">{msg}</p>}
          {a4 && (
            <PrintSheet onDone={() => setA4(false)}>
              <StatementSheet s={s} />
            </PrintSheet>
          )}
        </>
      )}
    </div>
  );
}

function StatementSheet({ s }: { s: CustomerStatement }) {
  const { t, i18n } = useTranslation();
  const { one, both } = useMoney();
  return (
    <div>
      <SheetHeader title={t('customers.statementTitle')}>
        <div>{t('customers.period', { from: s.from, to: s.to })}</div>
      </SheetHeader>
      <p>
        <strong>{s.customer.name}</strong>
        {s.customer.company ? ` · ${s.customer.company}` : ''}
        {s.customer.nif ? ` · NIF ${s.customer.nif}` : ''}
        {s.customer.phone ? ` · ${s.customer.phone}` : ''}
      </p>
      <table>
        <thead>
          <tr>
            <th>{t('customers.date')}</th>
            <th>{t('customers.operation')}</th>
            <th className="num">CDF</th>
            <th className="num">USD</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={2}>
              <strong>{t('customers.opening')}</strong>
            </td>
            <td className="num">{one(s.opening.CDF, 'CDF')}</td>
            <td className="num">{one(s.opening.USD, 'USD')}</td>
          </tr>
          {s.lines.map((l, i) => (
            <tr key={i}>
              <td>{new Date(l.at).toLocaleDateString(i18n.language)}</td>
              <td>
                {t(`customers.kinds.${l.kind}`)} {l.reference ?? ''}
              </td>
              <td className="num">{l.currency === 'CDF' ? one(l.amount, 'CDF') : ''}</td>
              <td className="num">{l.currency === 'USD' ? one(l.amount, 'USD') : ''}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={2}>
              <strong>{t('customers.closing')}</strong>
            </td>
            <td className="num">
              <strong>{one(s.closing.CDF, 'CDF')}</strong>
            </td>
            <td className="num">
              <strong>{one(s.closing.USD, 'USD')}</strong>
            </td>
          </tr>
        </tbody>
      </table>
      <p>
        {t('customers.totalsLine', {
          sales: both(s.totals.credit_sale),
          notes: both(s.totals.credit_note),
          settlements: both(s.totals.settlement),
        })}
      </p>
      {s.closingInCdf !== null && (
        <p>{t('customers.inCdf', { amount: one(s.closingInCdf, 'CDF') })}</p>
      )}
      <p style={{ fontSize: '9pt' }}>
        {t('customers.generatedAt', {
          date: new Date(s.generatedAt).toLocaleString(i18n.language),
        })}
      </p>
    </div>
  );
}

// ——— Règle 10 : historique ———

function HistoryView({ customer }: { customer: Customer }) {
  const { t, i18n } = useTranslation();
  const { both } = useMoney();
  const { data } = useHistory(customer.id);
  if (!data) return <p className="text-sm text-muted">{t('catalog.loading')}</p>;
  return (
    <div className="flex flex-col gap-3" data-testid="customer-history">
      <h4 className="text-sm font-semibold">{t('customers.favourites')}</h4>
      {data.favourites.length === 0 ? (
        <p className="text-sm text-muted">{t('customers.noHistory')}</p>
      ) : (
        <p className="text-sm">
          {data.favourites.map((f) => `${f.name} (${f.quantity})`).join(' · ')}
        </p>
      )}
      <h4 className="text-sm font-semibold">{t('customers.monthly')}</h4>
      <ul className="text-sm">
        {data.monthly.map((m) => (
          <li key={m.month} className="flex justify-between border-b border-line py-1">
            <span>
              {new Date(`${m.month}-01T00:00:00`).toLocaleDateString(i18n.language, {
                month: 'long',
                year: 'numeric',
              })}{' '}
              · {t('customers.ticketCount', { count: m.tickets })}
            </span>
            <span className="tabular-nums">{both(m.total)}</span>
          </li>
        ))}
      </ul>
      <h4 className="text-sm font-semibold">{t('customers.tickets')}</h4>
      <ul className="text-sm">
        {data.tickets.map((x) => (
          <li key={x.id} className="flex justify-between border-b border-line py-1">
            <span>
              {x.number}
              {x.closedAt ? ` · ${new Date(x.closedAt).toLocaleDateString(i18n.language)}` : ''}
              {x.status !== 'paid' ? ` · ${t(`customers.ticketStatus.${x.status}`)}` : ''}
            </span>
            <span className="tabular-nums">{both(x.total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
