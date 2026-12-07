import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatMoney,
  parseMoneyInput,
  type TicketDetail,
  type TicketLineView,
} from '@restokasa/shared';
import { Modal, dangerBtn, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { useSalesMutations } from './api';

const chooseBtn =
  'min-h-14 rounded-xl border-2 border-line px-4 text-base font-semibold aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary';

function useGuarded(ticketId: string, onDone: () => void) {
  const { guarded } = useSalesMutations();
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const run = async (path: string, body: unknown) => {
    setError(null);
    try {
      const res = await guarded.mutateAsync({ id: ticketId, path, body });
      if (res) onDone();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const errorBox = error && (
    <p role="alert" className="text-base text-danger-ink">
      {error}
    </p>
  );
  return { run, errorBox, busy: guarded.isPending };
}

/** Motifs proposés en un toucher (F2.10, F2.11) ; saisie libre possible */
function ReasonPicker({
  value,
  onChange,
  presets,
}: {
  value: string;
  onChange: (v: string) => void;
  presets: string[];
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-base font-semibold">{t('order.edit.reason')}</legend>
      <div className="flex flex-wrap gap-2">
        {presets.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={value === p}
            className={chooseBtn}
            onClick={() => onChange(p)}
          >
            {p}
          </button>
        ))}
      </div>
      <input
        className={inputCls}
        maxLength={200}
        value={value}
        placeholder={t('order.edit.reasonHint')}
        onChange={(e) => onChange(e.target.value)}
        data-testid="reason-input"
      />
    </fieldset>
  );
}

/** Formulaire de remise : %, montant ou offert (F2.10) */
function DiscountForm({
  ticketId,
  line,
  currencies,
  onDone,
}: {
  ticketId: string;
  line: TicketLineView | null;
  currencies: ('CDF' | 'USD')[];
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<'percent' | 'amount' | 'free'>(line ? 'free' : 'percent');
  const [percent, setPercent] = useState('10');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<'CDF' | 'USD'>(line?.currency ?? currencies[0] ?? 'CDF');
  const [reason, setReason] = useState('');
  const { run, errorBox, busy } = useGuarded(ticketId, onDone);
  const minor = parseMoneyInput(amount, currency);
  const rateBp = Math.round(Number(percent.replace(',', '.')) * 100);
  const valid =
    reason.trim().length >= 2 &&
    (kind === 'free' ||
      (kind === 'percent' && Number.isInteger(rateBp) && rateBp >= 1 && rateBp <= 10_000) ||
      (kind === 'amount' && minor !== null && minor > 0));
  const presets = t(kind === 'free' ? 'order.edit.freeReasons' : 'order.edit.discountReasons', {
    returnObjects: true,
  }) as string[];

  return (
    <div className="flex flex-col gap-4" data-testid="discount-form">
      <div className="flex gap-2">
        {(['percent', 'amount', 'free'] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            className={`${chooseBtn} flex-1`}
            onClick={() => setKind(k)}
            data-testid={`discount-kind-${k}`}
          >
            {t(`order.edit.kinds.${k}`)}
          </button>
        ))}
      </div>
      {kind === 'percent' && (
        <label className="flex items-center gap-2 text-base">
          <input
            className={`${inputCls} w-28`}
            inputMode="decimal"
            value={percent}
            onChange={(e) => setPercent(e.target.value)}
            data-testid="discount-percent"
          />
          %
        </label>
      )}
      {kind === 'amount' && (
        <div className="flex items-center gap-2">
          <input
            className={`${inputCls} w-40`}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            data-testid="discount-amount"
          />
          {(line ? [line.currency] : currencies).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={currency === c}
              className={chooseBtn}
              onClick={() => setCurrency(c)}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      <ReasonPicker value={reason} onChange={setReason} presets={presets} />
      <button
        type="button"
        className={primaryBtn}
        disabled={!valid || busy}
        data-testid="discount-apply"
        onClick={() =>
          void run('discounts', {
            kind,
            lineId: line?.id ?? null,
            reason: reason.trim(),
            ...(kind === 'percent' ? { rateBp } : {}),
            ...(kind === 'amount' ? { amount: minor, currency } : {}),
          })
        }
      >
        {kind === 'free' ? t('order.edit.applyFree') : t('order.edit.applyDiscount')}
      </button>
      {errorBox}
    </div>
  );
}

/**
 * Toucher une ligne : retirer (F2.11 — motif et responsable après l'envoi)
 * ou accorder une remise / un offert (F2.10).
 */
export function LineDialog({
  ticket,
  line,
  onClose,
}: {
  ticket: TicketDetail;
  line: TicketLineView;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<'void' | 'discount'>('void');
  const [stockOutcome, setStockOutcome] = useState<'restock' | 'lost'>('lost');
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState('');
  const { run, errorBox, busy } = useGuarded(ticket.id, onClose);
  const sent = line.kitchenStatus !== 'pending';
  const lineDiscount = ticket.discounts.find((d) => d.lineId === line.id);

  return (
    <Modal title={`${line.quantity}× ${line.name}`} onClose={onClose}>
      <div className="flex flex-col gap-4" data-testid="line-dialog">
        <p className="text-base">
          {formatMoney(line.net, line.currency, i18n.language)}
          {line.discount > 0 && (
            <span className="ml-2 opacity-70">
              (
              {t('order.edit.discounted', {
                amount: formatMoney(line.discount, line.currency, i18n.language),
              })}
              )
            </span>
          )}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            aria-pressed={tab === 'void'}
            className={`${chooseBtn} flex-1`}
            onClick={() => setTab('void')}
            data-testid="line-tab-void"
          >
            {t('order.edit.void')}
          </button>
          <button
            type="button"
            aria-pressed={tab === 'discount'}
            className={`${chooseBtn} flex-1`}
            onClick={() => setTab('discount')}
            data-testid="line-tab-discount"
          >
            {t('order.edit.discount')}
          </button>
        </div>

        {tab === 'void' && (
          <>
            {line.quantity > 1 && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  className={chooseBtn}
                  aria-label="−"
                  onClick={() => setQuantity(Math.max(1, quantity - 1))}
                >
                  −
                </button>
                <span className="min-w-10 text-center text-xl font-bold">{quantity}</span>
                <button
                  type="button"
                  className={chooseBtn}
                  aria-label="+"
                  onClick={() => setQuantity(Math.min(line.quantity, quantity + 1))}
                >
                  +
                </button>
              </div>
            )}
            {sent && (
              <>
                <p className="text-base text-accent-ink">{t('order.edit.alreadySent')}</p>
                <ReasonPicker
                  value={reason}
                  onChange={setReason}
                  presets={t('order.edit.voidReasons', { returnObjects: true }) as string[]}
                />
                {/* E8 (règle 4) — l'article déjà préparé : remis en stock ou perdu */}
                <div className="flex gap-2" role="radiogroup" aria-label={t('order.edit.stockOutcome')}>
                  {(['restock', 'lost'] as const).map((o) => (
                    <button
                      key={o}
                      type="button"
                      role="radio"
                      aria-checked={stockOutcome === o}
                      className={`${chooseBtn} flex-1 aria-checked:border-primary aria-checked:bg-primary aria-checked:text-on-primary`}
                      onClick={() => setStockOutcome(o)}
                      data-testid={`line-stock-${o}`}
                    >
                      {t(`order.edit.stock.${o}`)}
                    </button>
                  ))}
                </div>
              </>
            )}
            <button
              type="button"
              className={dangerBtn}
              disabled={busy || (sent && reason.trim().length < 2)}
              data-testid="line-void"
              onClick={() =>
                void run('void', {
                  lineId: line.id,
                  quantity,
                  ...(sent ? { reason: reason.trim(), stockOutcome } : {}),
                })
              }
            >
              {t('order.edit.voidCount', { count: quantity })}
            </button>
            {errorBox}
          </>
        )}

        {tab === 'discount' &&
          (lineDiscount ? (
            <CancelDiscount ticketId={ticket.id} discountId={lineDiscount.id} onDone={onClose} />
          ) : (
            <DiscountForm
              ticketId={ticket.id}
              line={line}
              currencies={[line.currency]}
              onDone={onClose}
            />
          ))}
      </div>
    </Modal>
  );
}

/** Retirer une remise (ajout d'une entrée d'annulation, jamais de suppression) */
function CancelDiscount({
  ticketId,
  discountId,
  onDone,
}: {
  ticketId: string;
  discountId: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const { run, errorBox, busy } = useGuarded(ticketId, onDone);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-base">{t('order.edit.hasDiscount')}</p>
      <ReasonPicker
        value={reason}
        onChange={setReason}
        presets={t('order.edit.cancelReasons', { returnObjects: true }) as string[]}
      />
      <button
        type="button"
        className={secondaryBtn}
        disabled={busy || reason.trim().length < 2}
        data-testid="discount-cancel"
        onClick={() => void run(`discounts/${discountId}/cancel`, { reason: reason.trim() })}
      >
        {t('order.edit.removeDiscount')}
      </button>
      {errorBox}
    </div>
  );
}

/** Remise sur toute l'addition */
export function BillDiscountDialog({
  ticket,
  onClose,
}: {
  ticket: TicketDetail;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const existing = ticket.discounts.find((d) => d.lineId === null);
  const currencies = (['CDF', 'USD'] as const).filter((c) => ticket.gross[c] > 0);
  return (
    <Modal title={t('order.edit.billDiscount')} onClose={onClose}>
      {existing ? (
        <CancelDiscount ticketId={ticket.id} discountId={existing.id} onDone={onClose} />
      ) : (
        <DiscountForm
          ticketId={ticket.id}
          line={null}
          currencies={[...currencies]}
          onDone={onClose}
        />
      )}
    </Modal>
  );
}
