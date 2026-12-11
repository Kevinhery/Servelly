import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { startSection, useUiStore } from '../store';
import { Link } from 'react-router';
import { formatMoney, type TicketDetail } from '@restokasa/shared';
import { Modal, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { formatTotals } from '../sales/OrderScreen';
import { PaidPrintButtons } from '../printing/PrintButtons';
import { useCheckout, useCreditNote } from './api';
import { api } from '../api';

const choiceBtn =
  'min-h-14 rounded-xl border-2 border-line px-4 text-base font-semibold aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary';

/**
 * Ticket payé = verrouillé (lecture seule). Toute correction passe par un
 * avoir (document négatif lié au ticket d'origine).
 */
export function PaidView({ ticket, title }: { ticket: TicketDetail; title: string }) {
  const start = startSection(useUiStore((s) => s.module));
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { data: c } = useCheckout(ticket.id);
  const [credit, setCredit] = useState(false);
  const lines = ticket.lines.filter((l) => l.quantity > 0 && !l.parentLineId);
  return (
    <div className="flex w-full max-w-3xl flex-col gap-4 text-left" data-testid="paid-view">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold">{title}</h2>
          <p className="text-base opacity-70">
            {ticket.number} · {ticket.waiterName}
          </p>
        </div>
        <span className="rounded-xl bg-success px-4 py-2 text-base font-bold text-white">
          {ticket.status === 'paid' ? t('pay.paid') : t('pay.closed')}
        </span>
      </div>
      <ul className="flex flex-col gap-1 rounded-2xl bg-surface p-4">
        {lines.map((l) => (
          <li key={l.id} className="flex justify-between text-base">
            <span>
              <strong>{l.quantity}×</strong> {l.name}
            </span>
            <span>{formatMoney(l.net, l.currency, locale)}</span>
          </li>
        ))}
        <li className="mt-2 flex justify-between border-t border-line pt-2 text-lg font-bold">
          <span>{t('order.total')}</span>
          <span data-testid="paid-total">{formatTotals(ticket.net, locale)}</span>
        </li>
      </ul>
      {c && (
        <>
          <ul className="flex flex-col gap-1 text-base">
            {c.payments.map((p) => (
              <li key={p.id} className="flex justify-between">
                <span>
                  {p.creditNoteId ? t('pay.refund') : t(`pay.methods.${p.method}`)}
                  {p.reference && ` · ${p.reference}`}
                </span>
                <span>{formatMoney(p.amount, p.currency, locale)}</span>
              </li>
            ))}
          </ul>
          {c.creditNotes.length > 0 && (
            <ul
              className="flex flex-col gap-1 rounded-xl bg-danger-soft p-3 text-base"
              data-testid="credit-notes"
            >
              {c.creditNotes.map((n) => (
                <li key={n.id} className="flex items-center justify-between gap-2">
                  <span>
                    {n.number} · {n.reason}
                  </span>
                  <span className="flex items-center gap-2">
                    − {formatTotals(n.amount, locale)}
                    {/* E13 — avoir imprimé avec ses mentions et les éléments du DEF */}
                    <PrintCreditNote id={n.id} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-3">
        <Link to={`../../${start}`} relative="path" className={`${secondaryBtn} flex items-center`}>
          {t(start === 'bar' ? 'order.backToBar' : 'order.backToFloor')}
        </Link>
        {ticket.status === 'paid' && <PaidPrintButtons ticketId={ticket.id} />}
        {ticket.status === 'paid' && (
          <button
            type="button"
            className={secondaryBtn}
            onClick={() => setCredit(true)}
            data-testid="credit-note-open"
          >
            {t('credit.create')}
          </button>
        )}
      </div>
      {credit && c && (
        <CreditNoteDialog
          ticket={ticket}
          hasCredit={c.hasCredit}
          onClose={() => setCredit(false)}
        />
      )}
    </div>
  );
}

function PrintCreditNote({ id }: { id: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | string>('idle');
  return (
    <>
      <button
        type="button"
        className={`${secondaryBtn} min-h-10 px-3 text-sm`}
        disabled={state === 'busy'}
        onClick={() => {
          setState('busy');
          api(`/api/credit-notes/${id}/print`, { method: 'POST', body: {} })
            .then(() => setState('done'))
            .catch((e: unknown) => setState(errorText(e)));
        }}
        data-testid="credit-note-print"
      >
        {state === 'done' ? t('credit.printed') : t('credit.print')}
      </button>
      {state !== 'idle' && state !== 'busy' && state !== 'done' && (
        <span role="alert" className="text-sm text-danger-ink">
          {state}
        </span>
      )}
    </>
  );
}

function CreditNoteDialog({
  ticket,
  hasCredit,
  onClose,
}: {
  ticket: TicketDetail;
  hasCredit: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const create = useCreditNote(ticket.id);
  const [all, setAll] = useState(true);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<'cash' | 'account'>(
    hasCredit ? 'account' : 'cash',
  );
  const [refundCurrency, setRefundCurrency] = useState<'CDF' | 'USD'>('CDF');
  const [error, setError] = useState<string | null>(null);
  const [refund, setRefund] = useState<{ CDF: number; USD: number } | null>(null);
  // E8 (règle 4) — remise en stock seulement si cochée
  const [restock, setRestock] = useState(false);
  const lines = ticket.lines.filter((l) => l.quantity > 0 && !l.parentLineId);
  const items = Object.entries(qty)
    .filter(([, q]) => q > 0)
    .map(([lineId, quantity]) => ({ lineId, quantity }));
  const presets = t('credit.reasons', { returnObjects: true }) as string[];
  const valid = reason.trim().length >= 2 && (all || items.length > 0);

  if (refund) {
    return (
      <Modal title={t('credit.create')} onClose={onClose}>
        <div className="flex flex-col items-center gap-4" data-testid="credit-done">
          <p className="text-xl font-bold">{t('credit.done')}</p>
          {(refund.CDF > 0 || refund.USD > 0) && (
            <p className="text-2xl font-bold" data-testid="credit-refund">
              {t('credit.giveBack', { amount: formatTotals(refund, i18n.language) })}
            </p>
          )}
          <button type="button" className={primaryBtn} onClick={onClose}>
            {t('pay.done')}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={t('credit.create')} onClose={onClose}>
      <div className="flex flex-col gap-4" data-testid="credit-dialog">
        <div className="flex gap-2">
          <button
            type="button"
            aria-pressed={all}
            className={`${choiceBtn} flex-1`}
            onClick={() => setAll(true)}
            data-testid="credit-all"
          >
            {t('credit.all')}
          </button>
          <button
            type="button"
            aria-pressed={!all}
            className={`${choiceBtn} flex-1`}
            onClick={() => setAll(false)}
            data-testid="credit-items"
          >
            {t('credit.some')}
          </button>
        </div>
        {!all && (
          <ul className="flex flex-col gap-2">
            {lines.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  aria-pressed={(qty[l.id] ?? 0) > 0}
                  className={`${choiceBtn} flex w-full justify-between`}
                  onClick={() =>
                    setQty((q) => ({ ...q, [l.id]: ((q[l.id] ?? 0) + 1) % (l.quantity + 1) }))
                  }
                  data-testid={`credit-line-${l.name}`}
                >
                  <span>
                    {qty[l.id] ?? 0} / {l.quantity} × {l.name}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-base font-semibold">{t('order.edit.reason')}</legend>
          <div className="flex flex-wrap gap-2">
            {presets.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={reason === p}
                className={choiceBtn}
                onClick={() => setReason(p)}
              >
                {p}
              </button>
            ))}
          </div>
          <input
            className={inputCls}
            value={reason}
            maxLength={200}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('order.edit.reasonHint')}
            data-testid="credit-reason"
          />
        </fieldset>
        <fieldset className="flex flex-wrap items-center gap-2">
          <legend className="mb-1 text-base font-semibold">{t('credit.refund')}</legend>
          <button
            type="button"
            aria-pressed={refundMethod === 'cash' && refundCurrency === 'CDF'}
            className={choiceBtn}
            onClick={() => {
              setRefundMethod('cash');
              setRefundCurrency('CDF');
            }}
            data-testid="credit-refund-CDF"
          >
            {t('credit.cashIn', { currency: 'FC' })}
          </button>
          <button
            type="button"
            aria-pressed={refundMethod === 'cash' && refundCurrency === 'USD'}
            className={choiceBtn}
            onClick={() => {
              setRefundMethod('cash');
              setRefundCurrency('USD');
            }}
            data-testid="credit-refund-USD"
          >
            {t('credit.cashIn', { currency: '$' })}
          </button>
          {hasCredit && (
            <button
              type="button"
              aria-pressed={refundMethod === 'account'}
              className={choiceBtn}
              onClick={() => setRefundMethod('account')}
              data-testid="credit-refund-account"
            >
              {t('credit.toAccount')}
            </button>
          )}
        </fieldset>
        <label className="flex items-center gap-2 text-base">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={restock}
            onChange={(e) => setRestock(e.target.checked)}
            data-testid="credit-restock"
          />
          {t('credit.restock')}
        </label>
        {error && (
          <p role="alert" className="text-base text-danger-ink">
            {error}
          </p>
        )}
        <button
          type="button"
          className={primaryBtn}
          disabled={!valid || create.isPending}
          data-testid="credit-submit"
          onClick={() =>
            create.mutate(
              {
                items: all ? [] : items,
                reason: reason.trim(),
                refundMethod,
                refundCurrency,
                restock,
              },
              {
                onSuccess: (r) => r && setRefund(r.refund),
                onError: (err) => setError(errorText(err)),
              },
            )
          }
        >
          {t('credit.submit')}
        </button>
      </div>
    </Modal>
  );
}
