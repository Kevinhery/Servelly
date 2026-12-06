import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TicketDetail } from '@restokasa/shared';
import { Modal, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { useFloor } from '../floor/api';
import { previewSplit, useOpenTickets, useSalesMutations } from './api';
import { formatTotals } from './OrderScreen';

type Dialog = 'move' | 'transfer' | 'merge' | 'split' | null;

const chooseBtn =
  'min-h-14 rounded-xl border-2 border-stone-300 px-4 text-lg font-semibold aria-pressed:border-orange-700 aria-pressed:bg-orange-700 aria-pressed:text-white dark:border-stone-600';

/** Actions sur l'addition : changer de table, transférer, fusionner (F2.8, F2.9), partager. */
export function TicketActions({ ticket }: { ticket: TicketDetail }) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<Dialog>(null);
  const hasLines = ticket.lines.some((l) => l.quantity > 0 && !l.parentLineId);
  const close = () => setDialog(null);
  const action = (key: Exclude<Dialog, null>, enabled = true) => (
    <button
      type="button"
      className={`${secondaryBtn} flex-1 text-base`}
      disabled={!enabled}
      onClick={() => setDialog(key)}
      data-testid={`ticket-${key}`}
    >
      {t(`order.actions.${key}`)}
    </button>
  );
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {action('move')}
        {action('transfer', hasLines)}
        {action('merge')}
        {action('split', hasLines)}
      </div>
      {dialog === 'move' && <MoveDialog ticket={ticket} onClose={close} />}
      {dialog === 'transfer' && <TransferDialog ticket={ticket} onClose={close} />}
      {dialog === 'merge' && <MergeDialog ticket={ticket} onClose={close} />}
      {dialog === 'split' && <SplitDialog ticket={ticket} onClose={close} />}
    </>
  );
}

function useAction() {
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, done: () => void) => {
    setError(null);
    try {
      await fn();
      done();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const errorBox = error && (
    <p role="alert" className="text-lg text-red-700 dark:text-red-400">
      {error}
    </p>
  );
  return { run, errorBox };
}

/** Grille des tables : libres seulement, ou toutes */
function TablePicker({
  freeOnly,
  exclude,
  onPick,
}: {
  freeOnly: boolean;
  exclude: string | null;
  onPick: (tableId: string) => void;
}) {
  const { data: floor } = useFloor();
  const { data: tickets = [] } = useOpenTickets();
  const busy = new Set(tickets.map((x) => x.tableId));
  if (!floor) return null;
  return (
    <div className="flex flex-col gap-3">
      {floor.zones.map((z) => {
        const tables = floor.tables.filter(
          (tb) => tb.zoneId === z.id && tb.id !== exclude && (!freeOnly || !busy.has(tb.id)),
        );
        if (tables.length === 0) return null;
        return (
          <div key={z.id}>
            <p className="mb-1 font-semibold">{z.name}</p>
            <div className="grid grid-cols-4 gap-2">
              {tables.map((tb) => (
                <button
                  key={tb.id}
                  type="button"
                  className={`min-h-14 rounded-xl text-lg font-bold text-white ${
                    busy.has(tb.id) ? 'bg-orange-600' : 'bg-emerald-600'
                  }`}
                  onClick={() => onPick(tb.id)}
                  data-testid={`pick-table-${tb.name}`}
                >
                  {tb.name}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MoveDialog({ ticket, onClose }: { ticket: TicketDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const { move } = useSalesMutations();
  const { run, errorBox } = useAction();
  return (
    <Modal title={t('order.actions.move')} onClose={onClose}>
      <p className="mb-3 text-base opacity-75">{t('order.moveHint')}</p>
      <TablePicker
        freeOnly
        exclude={ticket.tableId}
        onPick={(tableId) =>
          void run(() => move.mutateAsync({ id: ticket.id, body: { tableId } }), onClose)
        }
      />
      {errorBox}
    </Modal>
  );
}

function TransferDialog({ ticket, onClose }: { ticket: TicketDetail; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { transfer } = useSalesMutations();
  const { run, errorBox } = useAction();
  const lines = ticket.lines.filter((l) => l.quantity > 0 && !l.parentLineId);
  const [qty, setQty] = useState<Record<string, number>>({});
  const items = Object.entries(qty)
    .filter(([, q]) => q > 0)
    .map(([lineId, quantity]) => ({ lineId, quantity }));
  const bump = (id: string, max: number) =>
    setQty((c) => ({ ...c, [id]: ((c[id] ?? 0) + 1) % (max + 1) }));
  return (
    <Modal title={t('order.actions.transfer')} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-base opacity-75">{t('order.transferHint')}</p>
        <ul className="flex flex-col gap-2">
          {lines.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                aria-pressed={(qty[l.id] ?? 0) > 0}
                className={`${chooseBtn} flex w-full justify-between`}
                onClick={() => bump(l.id, l.quantity)}
                data-testid={`transfer-line-${l.name}`}
              >
                <span>
                  {qty[l.id] ?? 0} / {l.quantity} × {l.name}
                </span>
                <span>{formatTotals({ CDF: 0, USD: 0, [l.currency]: l.net }, i18n.language)}</span>
              </button>
            </li>
          ))}
        </ul>
        {items.length > 0 && (
          <>
            <p className="text-lg font-semibold">{t('order.transferTo')}</p>
            <TablePicker
              freeOnly={false}
              exclude={ticket.tableId}
              onPick={(tableId) =>
                void run(
                  () =>
                    transfer.mutateAsync({ id: ticket.id, body: { items, target: { tableId } } }),
                  onClose,
                )
              }
            />
          </>
        )}
        {errorBox}
      </div>
    </Modal>
  );
}

function MergeDialog({ ticket, onClose }: { ticket: TicketDetail; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { data: floor } = useFloor();
  const { data: tickets = [] } = useOpenTickets();
  const { merge } = useSalesMutations();
  const { run, errorBox } = useAction();
  const others = tickets.filter(
    (x) => x.id !== ticket.id && x.ownerStationId === ticket.ownerStationId,
  );
  const label = (x: (typeof tickets)[number]) =>
    x.type === 'table'
      ? t('order.tableTitle', { name: floor?.tables.find((tb) => tb.id === x.tableId)?.name ?? '' })
      : x.type === 'tab'
        ? t('order.tabTitle', { name: x.tabName })
        : `${t('order.counterTitle')} ${x.number}`;
  return (
    <Modal title={t('order.actions.merge')} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="text-base opacity-75">{t('order.mergeHint')}</p>
        {others.map((x) => (
          <button
            key={x.id}
            type="button"
            className={`${chooseBtn} flex justify-between`}
            data-testid={`merge-${label(x)}`}
            onClick={() =>
              void run(
                () => merge.mutateAsync({ id: ticket.id, body: { sourceTicketId: x.id } }),
                onClose,
              )
            }
          >
            <span>{label(x)}</span>
            <span>{formatTotals(x.net, i18n.language)}</span>
          </button>
        ))}
        {others.length === 0 && <p className="opacity-60">{t('order.noOtherTicket')}</p>}
        {errorBox}
      </div>
    </Modal>
  );
}

/**
 * F2.9 — partage : parts égales, ou par personne en touchant les articles
 * (une unité à la fois va dans la part sélectionnée).
 */
function SplitDialog({ ticket, onClose }: { ticket: TicketDetail; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const [mode, setMode] = useState<'equal' | 'items'>('equal');
  const [parts, setParts] = useState(Math.max(2, Math.min(ticket.covers, 50)));
  const [current, setCurrent] = useState(0);
  // lineId → quantité attribuée à chaque part
  const [assigned, setAssigned] = useState<Record<string, number[]>>({});
  const [result, setResult] = useState<{ CDF: number; USD: number }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lines = ticket.lines.filter((l) => l.quantity > 0 && !l.parentLineId);
  const left = (id: string, total: number) =>
    total - (assigned[id] ?? []).reduce((s, q) => s + q, 0);
  const complete = lines.every((l) => left(l.id, l.quantity) === 0);

  useEffect(() => {
    setResult(null);
    setError(null);
    if (mode === 'items' && !complete) return;
    const body =
      mode === 'equal'
        ? { mode, parts }
        : {
            mode,
            parts,
            assignment: Object.entries(assigned).flatMap(([lineId, qs]) =>
              qs.flatMap((quantity, part) => (quantity > 0 ? [{ lineId, quantity, part }] : [])),
            ),
          };
    let live = true;
    previewSplit(ticket.id, body).then(
      (r) => live && setResult(r),
      (err: unknown) => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
  }, [mode, parts, assigned, complete, ticket.id, ticket.net.CDF, ticket.net.USD]);

  const changeParts = (n: number) => {
    setParts(n);
    setAssigned({});
    setCurrent(0);
  };
  const give = (id: string, total: number) => {
    if (left(id, total) === 0) return;
    setAssigned((a) => {
      const qs = [...(a[id] ?? Array.from({ length: parts }, () => 0))];
      qs[current] = (qs[current] ?? 0) + 1;
      return { ...a, [id]: qs };
    });
  };

  return (
    <Modal title={t('order.actions.split')} onClose={onClose}>
      <div className="flex flex-col gap-4" data-testid="split-dialog">
        <div className="flex gap-2">
          {(['equal', 'items'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              className={`${chooseBtn} flex-1`}
              onClick={() => setMode(m)}
              data-testid={`split-mode-${m}`}
            >
              {t(`order.split.${m}`)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-lg">{t('order.split.parts')}</span>
          <button
            type="button"
            className={chooseBtn}
            aria-label="−"
            onClick={() => changeParts(Math.max(2, parts - 1))}
          >
            −
          </button>
          <span className="min-w-10 text-center text-2xl font-bold" data-testid="split-parts">
            {parts}
          </span>
          <button
            type="button"
            className={chooseBtn}
            aria-label="+"
            onClick={() => changeParts(Math.min(50, parts + 1))}
          >
            +
          </button>
        </div>

        {mode === 'items' && (
          <>
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: parts }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-pressed={current === i}
                  className={chooseBtn}
                  onClick={() => setCurrent(i)}
                  data-testid={`split-part-${i + 1}`}
                >
                  {t('order.split.person', { n: i + 1 })}
                </button>
              ))}
            </div>
            <p className="text-base opacity-75">{t('order.split.tapHint')}</p>
            <ul className="flex flex-col gap-2">
              {lines.map((l) => (
                <li key={l.id}>
                  <button
                    type="button"
                    className={`${chooseBtn} flex w-full justify-between`}
                    disabled={left(l.id, l.quantity) === 0}
                    onClick={() => give(l.id, l.quantity)}
                    data-testid={`split-line-${l.name}`}
                  >
                    <span>
                      {left(l.id, l.quantity)} × {l.name}
                    </span>
                    <span className="text-base opacity-75">
                      {(assigned[l.id] ?? [])
                        .map((q, i) => (q > 0 ? `P${i + 1}: ${q}` : ''))
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className={secondaryBtn} onClick={() => setAssigned({})}>
              {t('order.split.reset')}
            </button>
          </>
        )}

        {result && (
          <ol className="flex flex-col gap-1 text-xl" data-testid="split-result">
            {result.map((p, i) => (
              <li
                key={i}
                className="flex justify-between border-b border-stone-200 py-1 dark:border-stone-700"
              >
                <span>{t('order.split.person', { n: i + 1 })}</span>
                <strong>{formatTotals(p, i18n.language)}</strong>
              </li>
            ))}
          </ol>
        )}
        {error && (
          <p role="alert" className="text-lg text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
        <p className="text-base opacity-75">{t('order.split.paymentLater')}</p>
        <button type="button" className={primaryBtn} onClick={onClose}>
          {t('order.split.done')}
        </button>
      </div>
    </Modal>
  );
}
