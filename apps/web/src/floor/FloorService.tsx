import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import type { DiningTable, FloorResponse, Reservation, TicketSummary } from '@restokasa/shared';
import { ApiError } from '../api';
import { Modal, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { useOpenTickets, useSalesMutations } from '../sales/api';
import { formatTotals } from '../sales/OrderScreen';
import { tableStyle } from './FloorEditor';
import { usePaidToday } from '../payments/api';
import { useProfileBase } from '../components/Sidebar';
import { useCan } from '../auth/store';
import { localDay } from '../stay/api';
import { useReservations } from './api';

/** F2.2 — couleur selon l'état : libre, occupée, addition demandée */
const STATE_CLASS = {
  free: 'bg-success border-success-strong text-white',
  open: 'bg-primary border-primary text-on-primary',
  bill_requested: 'bg-accent border-accent-ink text-on-accent',
  // E11 (règle 3) — tenue pour une réservation, d'une heure avant à 30 min après
  reserved: 'bg-brand-blue border-brand-blue text-white',
} as const;

/** Temps écoulé depuis l'ouverture, en minutes ou heures */
export function elapsed(openedAt: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(openedAt).getTime()) / 60_000));
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

/** Plan en service (F2.2, F2.3) avec les ventes rapides en dessous. */
export function FloorService({ floor, zoneId }: { floor: FloorResponse; zoneId: string }) {
  const { t } = useTranslation();
  const { data: tickets = [] } = useOpenTickets();
  const { openTicket, error, goTo } = useOpenTicket();
  const [opening, setOpening] = useState<DiningTable | null>(null);
  const [choosing, setChoosing] = useState<TicketSummary[] | null>(null);
  const [seating, setSeating] = useState<{ table: DiningTable; r: Reservation } | null>(null);
  const can = useCan();
  const { data: reservations = [] } = useReservations(
    localDay(),
    localDay(),
    can('reservation.manage'),
  );
  const holding = new Map(
    reservations.filter((r) => r.phase === 'holding' && r.tableId).map((r) => [r.tableId, r]),
  );
  const now = new Date();
  const byTable = new Map(tickets.filter((x) => x.tableId).map((x) => [x.tableId, x]));
  // E7 (règle 5) — après une coupure réseau, une table peut avoir deux additions
  const allByTable = new Map<string, TicketSummary[]>();
  for (const x of tickets) {
    if (x.tableId) allByTable.set(x.tableId, [...(allByTable.get(x.tableId) ?? []), x]);
  }

  const zoneTables = floor.tables.filter((tb) => tb.zoneId === zoneId);
  const stateOf = (tb: DiningTable): keyof typeof STATE_CLASS => {
    const tk = byTable.get(tb.id);
    if (tk) return tk.status === 'bill_requested' ? 'bill_requested' : 'open';
    return holding.has(tb.id) ? 'reserved' : 'free';
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Légende des couleurs avec le nombre de tables dans chaque état */}
      <ul className="flex flex-wrap gap-2" data-testid="floor-legend">
        {(Object.keys(STATE_CLASS) as Array<keyof typeof STATE_CLASS>).map((st) => (
          <li
            key={st}
            className="flex min-h-10 items-center gap-2 rounded-full border border-line bg-surface px-4 text-base font-semibold"
          >
            <span className={`h-3 w-3 rounded-full ${STATE_CLASS[st].split(' ')[0]}`} aria-hidden />
            {t(`floor.states.${st}`)}
            <span className="text-muted" data-testid={`legend-${st}`}>
              {zoneTables.filter((tb) => stateOf(tb) === st).length}
            </span>
          </li>
        ))}
      </ul>
      <div
        data-testid="floor-service"
        className="relative w-full rounded-2xl border border-line bg-sunken"
        style={{ aspectRatio: '1000 / 600' }}
      >
        {zoneTables.map((tb) => {
          const tk = byTable.get(tb.id);
          const all = allByTable.get(tb.id) ?? [];
          const state = stateOf(tb);
          return (
            <button
              key={tb.id}
              type="button"
              data-testid={`table-${tb.name}`}
              data-state={state}
              className={`absolute flex flex-col items-center justify-center overflow-hidden border-2 shadow active:scale-95 ${STATE_CLASS[state]} ${
                tb.shape === 'round' ? 'rounded-full' : 'rounded-2xl'
              }`}
              style={tableStyle(tb)}
              onClick={() => {
                const r = holding.get(tb.id);
                if (all.length > 1) setChoosing(all);
                else if (tk) goTo(tk.id);
                else if (r) setSeating({ table: tb, r });
                else setOpening(tb);
              }}
            >
              <span className="text-lg font-bold">{tb.name}</span>
              {all.length > 1 ? (
                <span className="text-xs font-bold leading-tight" data-testid="table-multi">
                  {t('sync.twoTickets', { count: all.length })}
                </span>
              ) : tk ? (
                <>
                  <span className="text-xs leading-tight">
                    {elapsed(tk.openedAt, now)} · {t('order.covers', { count: tk.covers })}
                  </span>
                  <span className="text-xs leading-tight">{tk.waiterName}</span>
                </>
              ) : holding.get(tb.id) ? (
                <span className="text-xs font-semibold leading-tight" data-testid="table-reserved">
                  {holding.get(tb.id)?.time} · {holding.get(tb.id)?.name}
                </span>
              ) : (
                <span className="text-xs">{t('floor.seats', { count: tb.capacity })}</span>
              )}
            </button>
          );
        })}
      </div>

      <QuickSales floor={floor} />
      {error && (
        <p role="alert" className="text-base text-danger-ink">
          {error}
        </p>
      )}
      {choosing && (
        <Modal title={t('sync.chooseTicket')} onClose={() => setChoosing(null)}>
          <ul className="flex flex-col gap-2">
            {choosing.map((x) => (
              <li key={x.id}>
                <button
                  type="button"
                  className={`${secondaryBtn} w-full justify-between`}
                  onClick={() => {
                    setChoosing(null);
                    goTo(x.id);
                  }}
                  data-testid={`choose-ticket-${x.number}`}
                >
                  <span>{x.number}</span>
                  <span className="text-sm text-muted">
                    {x.waiterName} · {elapsed(x.openedAt, now)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {seating && (
        <Modal
          title={t('reservations.seatTitle', { table: seating.table.name })}
          onClose={() => setSeating(null)}
        >
          <div className="flex flex-col gap-3" data-testid="seat-dialog">
            <p className="text-base">
              {seating.r.time} · {seating.r.name} · {t('order.covers', { count: seating.r.covers })}
              {seating.r.phone ? ` · ${seating.r.phone}` : ''}
            </p>
            <button
              type="button"
              className={primaryBtn}
              data-testid="seat-reservation"
              onClick={() => {
                const { table, r } = seating;
                setSeating(null);
                void openTicket({
                  type: 'table',
                  tableId: table.id,
                  covers: Math.min(r.covers, 99),
                  reservationId: r.id,
                });
              }}
            >
              {t('reservations.seat')}
            </button>
            <button
              type="button"
              className={secondaryBtn}
              data-testid="seat-other"
              onClick={() => {
                const { table } = seating;
                setSeating(null);
                setOpening(table);
              }}
            >
              {t('reservations.openAnyway')}
            </button>
          </div>
        </Modal>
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
    </div>
  );
}

/** Ouvre une addition puis l'affiche ; table prise entre-temps : on rejoint celle du collègue. */
export function useOpenTicket() {
  const navigate = useNavigate();
  const base = useProfileBase();
  const errorText = useErrorText();
  const { open } = useSalesMutations();
  const [error, setError] = useState<string | null>(null);
  /** `addProductId` : produit à ajouter dès l'ouverture (recherche, suggestions de l'accueil) */
  const goTo = (id: string, addProductId?: string) =>
    navigate(`${base}/ticket/${id}`, addProductId ? { state: { addProductId } } : undefined);
  const openTicket = async (
    input: Parameters<typeof open.mutateAsync>[0],
    addProductId?: string,
  ) => {
    setError(null);
    try {
      const created = await open.mutateAsync(input);
      goTo(created.id, addProductId);
    } catch (err) {
      const busy = err instanceof ApiError && err.code === 'TABLE_BUSY';
      const existing = busy
        ? (err.details as { ticketId?: string } | undefined)?.ticketId
        : undefined;
      if (existing) return goTo(existing, addProductId);
      setError(errorText(err));
    }
  };
  return { openTicket, error, goTo };
}

/**
 * Vente comptoir (F2.4), onglets bar (F2.13) et tickets payés du jour :
 * sous le plan de salle (module Table) et en écran de départ du module Bar.
 */
export function QuickSales({ floor }: { floor: FloorResponse }) {
  const { t, i18n } = useTranslation();
  const { data: tickets = [] } = useOpenTickets();
  const { openTicket, error, goTo } = useOpenTicket();
  const [tabName, setTabName] = useState<string | null>(null);
  const [paidOpen, setPaidOpen] = useState(false);
  const others = tickets.filter((x) => !x.tableId);
  const label = (x: TicketSummary) =>
    x.type === 'tab'
      ? (x.tabName ?? '')
      : x.type === 'kiosk'
        ? t('customerOrders.kiosk', { label: x.tabName ?? '' })
        : t('order.counterTitle');

  return (
    <div className="flex flex-col gap-3">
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
            className="min-h-12 rounded-xl bg-primary px-4 text-base font-semibold text-on-primary"
            data-testid={`open-ticket-${x.tabName ?? x.number}`}
            onClick={() => goTo(x.id)}
          >
            {label(x)} · {formatTotals(x.net, i18n.language)}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-base text-danger-ink">
          {error}
        </p>
      )}
      {paidOpen && (
        <PaidTodayDialog floor={floor} onPick={goTo} onClose={() => setPaidOpen(false)} />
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
export function CoversDialog({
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
            className="min-h-16 rounded-2xl bg-primary text-xl font-bold text-white active:scale-95"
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
        : x.type === 'kiosk'
          ? t('customerOrders.kiosk', { label: x.tabName ?? '' })
          : t('order.counterTitle');
  return (
    <Modal title={t('pay.paidToday')} onClose={onClose}>
      <ul className="flex flex-col gap-2" data-testid="paid-list">
        {data.map((x) => (
          <li key={x.id}>
            <button
              type="button"
              className="flex min-h-14 w-full items-center justify-between rounded-xl border-2 border-line px-4 text-base"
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
