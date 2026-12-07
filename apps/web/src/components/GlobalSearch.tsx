import {
  ArrowRight,
  CalendarDays,
  ConciergeBell,
  DoorOpen,
  IdCard,
  Package,
  Receipt,
  Search,
} from './icons';
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { formatMoney } from '@restokasa/shared';
import { useCan } from '../auth/store';
import { useCatalog } from '../catalog/api';
import { inputCls } from '../catalog/ui';
import { useFloor } from '../floor/api';
import { CoversDialog, useOpenTicket } from '../floor/FloorService';
import { NewOrderDialog } from '../sales/NewOrder';
import { useOpenTickets } from '../sales/api';
import { localDay, useGuests, usePlanning } from '../stay/api';
import { useUiStore } from '../store';
import { visibleNav } from './nav';
import { useProfileBase } from './Sidebar';

interface Result {
  key: string;
  kind: 'product' | 'table' | 'ticket' | 'screen' | 'room' | 'guest' | 'booking';
  label: string;
  hint?: string;
  icon: ReactNode;
  run(): void;
}

const MAX_PER_KIND = 5;
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * F16.6 — recherche générale de la barre du haut, sur tous les écrans :
 * produits (nom ou code-barres), tables, additions et onglets ouverts, écrans
 * du menu. Dans Stay : chambres, clients de l'hôtel et réservations.
 * Tout est cherché sur le serveur local : aucun accès à Internet.
 */
export function GlobalSearch() {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const module = useUiStore((s) => s.module);
  const navigate = useNavigate();
  const base = useProfileBase();
  const stay = module === 'stay';
  // Plats, tables et additions : seulement dans Table et Bar
  const sell = can('pos.sell') && !stay;
  const book = stay && can('stay.book');
  const seeRooms = stay && (book || can('room.status'));
  const { data: catalog } = useCatalog();
  const { data: floor } = useFloor();
  const { data: tickets = [] } = useOpenTickets();
  const { openTicket, goTo } = useOpenTicket();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [newOrderFor, setNewOrderFor] = useState<string | null>(null);
  const [coversFor, setCoversFor] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { data: planning } = usePlanning(localDay(), 30, seeRooms);
  const { data: guests = [] } = useGuests(query.trim(), book && query.trim().length > 0);

  const close = () => {
    setOpen(false);
    setQuery('');
    inputRef.current?.blur();
  };

  const results = useMemo<Result[]>(() => {
    const q = norm(query.trim());
    if (!q) return [];
    const out: Result[] = [];
    if (sell && catalog) {
      out.push(
        ...catalog.products
          .filter((p) => p.available && (norm(p.name).includes(q) || p.barcode === query.trim()))
          .slice(0, MAX_PER_KIND)
          .map<Result>((p) => ({
            key: `product-${p.id}`,
            kind: 'product',
            label: p.name,
            hint: formatMoney(p.basePrice, p.currency, i18n.language),
            icon: <Package size={20} aria-hidden="true" />,
            run: () => setNewOrderFor(p.id),
          })),
      );
    }
    if (sell && floor) {
      out.push(
        ...floor.tables
          .filter(
            (tb) =>
              norm(t('order.tableTitle', { name: tb.name })).includes(q) || norm(tb.name) === q,
          )
          .slice(0, MAX_PER_KIND)
          .map<Result>((tb) => {
            const tk = tickets.find((x) => x.tableId === tb.id);
            return {
              key: `table-${tb.id}`,
              kind: 'table',
              label: t('order.tableTitle', { name: tb.name }),
              hint: tk ? t('floor.states.open') : t('floor.states.free'),
              icon: <ConciergeBell size={20} aria-hidden="true" />,
              run: () => (tk ? goTo(tk.id) : setCoversFor(tb.id)),
            };
          }),
      );
      out.push(
        ...tickets
          .filter(
            (x) => !x.tableId && (norm(x.tabName ?? '').includes(q) || norm(x.number).includes(q)),
          )
          .slice(0, MAX_PER_KIND)
          .map<Result>((x) => ({
            key: `ticket-${x.id}`,
            kind: 'ticket',
            label: x.tabName ?? `${t('order.counterTitle')} ${x.number}`,
            hint: x.number,
            icon: <Receipt size={20} aria-hidden="true" />,
            run: () => goTo(x.id),
          })),
      );
    }
    if (seeRooms && planning) {
      out.push(
        ...planning.rooms
          .filter((rm) => norm(rm.number).includes(q))
          .slice(0, MAX_PER_KIND)
          .map<Result>((rm) => ({
            key: `room-${rm.id}`,
            kind: 'room',
            label: t('stay.home.roomLabel', { number: rm.number }),
            hint: t(`stay.roomStatus.${rm.status}`),
            icon: <DoorOpen size={20} aria-hidden="true" />,
            run: () => void navigate(`${base}/rooms`),
          })),
      );
    }
    if (book) {
      out.push(
        ...guests.slice(0, MAX_PER_KIND).map<Result>((g) => ({
          key: `guest-${g.id}`,
          kind: 'guest',
          label: g.name,
          hint: g.phone ?? g.company ?? '',
          icon: <IdCard size={20} aria-hidden="true" />,
          run: () => void navigate(`${base}/guests`),
        })),
      );
      out.push(
        ...(planning?.bookings ?? [])
          .filter(
            (b) =>
              b.status !== 'cancelled' &&
              (norm(b.number).includes(q) || norm(b.guestName).includes(q)),
          )
          .slice(0, MAX_PER_KIND)
          .map<Result>((b) => ({
            key: `booking-${b.id}`,
            kind: 'booking',
            label: `${b.number} · ${b.guestName}`,
            hint: b.kind === 'passage' ? `${b.arrival} ${b.startTime ?? ''}` : b.arrival,
            icon: <CalendarDays size={20} aria-hidden="true" />,
            run: () => void navigate(`${base}/planning`),
          })),
      );
    }
    out.push(
      ...visibleNav(can, module)
        .filter((item) => item.to !== undefined && norm(t(`nav.${item.id}`)).includes(q))
        .map<Result>((item) => ({
          key: `screen-${item.id}`,
          kind: 'screen',
          label: t(`nav.${item.id}`),
          icon: <item.icon size={20} aria-hidden="true" />,
          run: () => void navigate(item.to ? `${base}/${item.to}` : base),
        })),
    );
    return out;
  }, [
    query,
    sell,
    catalog,
    floor,
    tickets,
    can,
    module,
    base,
    t,
    i18n.language,
    goTo,
    navigate,
    seeRooms,
    book,
    planning,
    guests,
  ]);

  const pick = (r: Result) => {
    close();
    r.run();
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // Douchette : un code-barres exact choisit directement le produit
      const r = results[active] ?? results[0];
      if (r) pick(r);
    } else if (e.key === 'Escape') {
      close();
    }
  };

  const coversTable = floor?.tables.find((tb) => tb.id === coversFor);

  return (
    <div className="relative w-full max-w-xl" data-testid="global-search">
      <Search
        size={20}
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
      />
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls="global-search-results"
        aria-label={t('search.label')}
        placeholder={t(stay ? 'search.placeholderStay' : 'search.placeholder')}
        className={`${inputCls} glass-input min-h-10! rounded-full pl-10 text-sm!`}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKey}
        data-testid="global-search-input"
      />
      {open && query.trim() !== '' && (
        <ul
          id="global-search-results"
          role="listbox"
          className="glass-panel absolute top-full right-0 left-0 z-40 mt-2 flex max-h-[70vh] flex-col gap-1 overflow-y-auto rounded-2xl border border-line p-2 shadow-xl"
        >
          {results.length === 0 && (
            <li className="px-3 py-3 text-base text-muted">{t('search.none')}</li>
          )}
          {results.map((r, i) => (
            <li key={r.key} role="option" aria-selected={i === active}>
              <button
                type="button"
                data-testid={`search-result-${r.kind}-${r.label}`}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-base aria-selected:bg-sunken hover:bg-sunken"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(r)}
              >
                <span className="text-primary-ink">{r.icon}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-semibold">{r.label}</span>
                  <span className="text-xs text-muted">{t(`search.kinds.${r.kind}`)}</span>
                </span>
                {r.hint && <span className="text-sm font-semibold text-muted">{r.hint}</span>}
                <ArrowRight size={16} aria-hidden="true" className="text-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {newOrderFor && (
        <NewOrderDialog productId={newOrderFor} onClose={() => setNewOrderFor(null)} />
      )}
      {coversTable && (
        <CoversDialog
          table={coversTable}
          onClose={() => setCoversFor(null)}
          onOpen={(covers) => {
            setCoversFor(null);
            void openTicket({ type: 'table', tableId: coversTable.id, covers });
          }}
        />
      )}
    </div>
  );
}
