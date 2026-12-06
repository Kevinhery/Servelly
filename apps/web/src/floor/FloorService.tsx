import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import type { DiningTable, FloorResponse, TicketSummary } from '@restokasa/shared';
import { ApiError } from '../api';
import { Modal, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { useOpenTickets, useSalesMutations } from '../sales/api';
import { formatTotals } from '../sales/OrderScreen';
import { tableStyle } from './FloorEditor';
import { usePaidToday } from '../payments/api';

/** F2.2 — couleur selon l'état : libre, occupée, addition demandée */
const STATE_CLASS = {
  free: 'bg-emerald-600 border-emerald-800',
  open: 'bg-orange-600 border-orange-800',
  bill_requested: 'bg-sky-600 border-sky-800',
} as const;

/** Temps écoulé depuis l'ouverture, en minutes ou heures */
export function elapsed(openedAt: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(openedAt).getTime()) / 60_000));
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Plan en service (F2.2, F2.3) + vente comptoir (F2.4) et onglets bar (F2.13).
 */
export function FloorService({ floor, zoneId }: { floor: FloorResponse; zoneId: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const { data: tickets = [] } = useOpenTickets();
  const { open } = useSalesMutations();
  const [opening, setOpening] = useState<DiningTable | null>(null);
  const [tabName, setTabName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paidOpen, setPaidOpen] = useState(false);
  const now = new Date();
  const byTable = new Map(tickets.filter((x) => x.tableId).map((x) => [x.tableId, x]));
  const others = tickets.filter((x) => !x.tableId);
  const goTo = (id: string) => navigate(`../ticket/${id}`, { relative: 'path' });

  const openTicket = async (input: Parameters<typeof open.mutateAsync>[0]) => {
    setError(null);
    try {
      const created = await open.mutateAsync(input);
      goTo(created.id);
    } catch (err) {
      // Table prise entre-temps par un collègue : on rejoint son addition
      const busy = err instanceof ApiError && err.code === 'TABLE_BUSY';
      const existing = busy
        ? (err.details as { ticketId?: string } | undefined)?.ticketId
        : undefined;
      if (existing) return goTo(existing);
      setError(errorText(err));
    }
  };

  const label = (x: TicketSummary) =>
    x.type === 'tab' ? (x.tabName ?? '') : t('order.counterTitle');

  return (
    <div className="flex flex-col gap-4">
      <div
        data-testid="floor-service"
        className="relative w-full rounded-2xl bg-stone-100 dark:bg-stone-800"
        style={{ aspectRatio: '1000 / 600' }}
      >
        {floor.tables
          .filter((tb) => tb.zoneId === zoneId)
          .map((tb) => {
            const tk = byTable.get(tb.id);
            const state = tk
              ? tk.status === 'bill_requested'
                ? 'bill_requested'
                : 'open'
              : 'free';
            return (
              <button
                key={tb.id}
                type="button"
                data-testid={`table-${tb.name}`}
                data-state={state}
                className={`absolute flex flex-col items-center justify-center overflow-hidden border-2 text-white shadow active:scale-95 ${STATE_CLASS[state]} ${
                  tb.shape === 'round' ? 'rounded-full' : 'rounded-xl'
                }`}
                style={tableStyle(tb)}
                onClick={() => (tk ? goTo(tk.id) : setOpening(tb))}
              >
                <span className="text-xl font-bold">{tb.name}</span>
                {tk ? (
                  <>
                    <span className="text-xs leading-tight">
                      {elapsed(tk.openedAt, now)} · {t('order.covers', { count: tk.covers })}
                    </span>
                    <span className="text-xs leading-tight">{tk.waiterName}</span>
                  </>
                ) : (
                  <span className="text-xs">{t('floor.seats', { count: tb.capacity })}</span>
                )}
              </button>
            );
          })}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={primaryBtn}
          onClick={() => openTicket({ type: 'counter' })}
          data-testid="counter-sale"
        >
          {t('order.counterSale')}
        </button>
        <button
          type="button"
          className={secondaryBtn}
          onClick={() => setPaidOpen(true)}
          data-testid="paid-tickets"
        >
          {t('pay.paidToday')}
        </button>
        <button
          type="button"
          className={secondaryBtn}
          onClick={() => setTabName('')}
          data-testid="new-tab"
        >
          + {t('order.newTab')}
        </button>
        {others.map((x) => (
          <button
            key={x.id}
            type="button"
            className="min-h-12 rounded-xl bg-orange-600 px-4 text-lg font-semibold text-white"
            data-testid={`open-ticket-${x.tabName ?? x.number}`}
            onClick={() => goTo(x.id)}
          >
            {label(x)} · {formatTotals(x.net, i18n.language)}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-lg text-red-700 dark:text-red-400">
          {error}
        </p>
      )}

      {paidOpen && (
        <PaidTodayDialog floor={floor} onPick={goTo} onClose={() => setPaidOpen(false)} />
      )}
      {opening && (
        <CoversDialog
          table={opening}
          onClose={() => setOpening(null)}
          onOpen={(covers) => {
            setOpening(null);
            void openTicket({ type: 'table', tableId: opening.id, covers });
          }}
        />
      )}
      {tabName !== null && (
        <Modal title={t('order.newTab')} onClose={() => setTabName(null)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const name = tabName.trim();
              setTabName(null);
              if (name) void openTicket({ type: 'tab', tabName: name });
            }}
          >
            <input
              className={inputCls}
              autoFocus
              required
              maxLength={40}
              placeholder={t('order.tabHint')}
              value={tabName}
              onChange={(e) => setTabName(e.target.value)}
              data-testid="tab-name"
            />
            <button type="submit" className={primaryBtn} data-testid="tab-open">
              {t('order.openTab')}
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}

/** F2.3 — nombre de couverts : gros boutons, un seul toucher. */
function CoversDialog({
  table,
  onOpen,
  onClose,
}: {
  table: DiningTable;
  onOpen: (covers: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const max = Math.max(table.capacity, 8);
  return (
    <Modal title={t('order.howMany', { name: table.name })} onClose={onClose}>
      <div className="grid grid-cols-4 gap-3" data-testid="covers-dialog">
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            className="min-h-16 rounded-2xl bg-orange-700 text-2xl font-bold text-white active:scale-95"
            data-testid={`covers-${n}`}
            onClick={() => onOpen(n)}
          >
            {n}
          </button>
        ))}
      </div>
    </Modal>
  );
}

/** Tickets payés du jour : consultation et avoir */
function PaidTodayDialog({
  floor,
  onPick,
  onClose,
}: {
  floor: FloorResponse;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { data = [] } = usePaidToday(true);
  const label = (x: (typeof data)[number]) =>
    x.type === 'table'
      ? t('order.tableTitle', { name: floor.tables.find((tb) => tb.id === x.tableId)?.name ?? '' })
      : x.type === 'tab'
        ? t('order.tabTitle', { name: x.tabName })
        : t('order.counterTitle');
  return (
    <Modal title={t('pay.paidToday')} onClose={onClose}>
      <ul className="flex flex-col gap-2" data-testid="paid-list">
        {data.map((x) => (
          <li key={x.id}>
            <button
              type="button"
              className="flex min-h-14 w-full items-center justify-between rounded-xl border-2 border-stone-300 px-4 text-lg dark:border-stone-600"
              onClick={() => onPick(x.id)}
              data-testid={`paid-${x.number}`}
            >
              <span>
                {x.number} · {label(x)} ·{' '}
                {new Date(x.closedAt).toLocaleTimeString(i18n.language, {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                {x.credited && ` · ${t('pay.credited')}`}
              </span>
              <strong>{formatTotals(x.net, i18n.language)}</strong>
            </button>
          </li>
        ))}
        {data.length === 0 && <li className="opacity-60">{t('pay.noPaid')}</li>}
      </ul>
    </Modal>
  );
}
