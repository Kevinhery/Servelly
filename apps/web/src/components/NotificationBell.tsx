import { Bell, BellRing, Boxes, ChefHat, Clock, HandCoins, Percent, Printer, Vault } from './icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useNavigate } from 'react-router';
import type { FloorResponse, TicketSummary } from '@restokasa/shared';
import { useCan } from '../auth/store';
import { useFloor } from '../floor/api';
import { elapsed } from '../floor/FloorService';
import { useCurrentRate } from '../payments/api';
import { usePrintJobs } from '../printing/SettingsPage';
import { useKitchen } from '../kitchen/KitchenPage';
import { useOpenTickets } from '../sales/api';
import { useProfileBase } from './Sidebar';
import { hasPending, useUploadStatus } from '../cash/uploads';
import { useStock } from '../stock/api';

/** Une addition ouverte depuis plus longtemps que ce seuil est signalée */
const LONG_OPEN_MINUTES = 120;

interface Notice {
  id: string;
  tone: 'accent' | 'danger' | 'muted';
  icon: ReactNode;
  text: string;
  to?: string;
}

function ticketLabel(t: TFunction, x: TicketSummary, floor?: FloorResponse) {
  const table = floor?.tables.find((tb) => tb.id === x.tableId);
  if (table) return t('order.tableTitle', { name: table.name });
  return x.tabName ?? `${t('order.counterTitle')} ${x.number}`;
}

/**
 * F16.6 — cloche des notifications de la barre du haut. Elle montre ce qui
 * demande une action maintenant, calculé à partir des données du poste :
 * taux du jour pas saisi, additions demandées, additions ouvertes depuis
 * longtemps. commandes en attente par poste (E6). Plus tard : ruptures (E8). Clôtures pas encore envoyées en ligne (E16).
 */
export function NotificationBell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const base = useProfileBase();
  const { data: rate } = useCurrentRate();
  const { data: tickets = [] } = useOpenTickets();
  const { data: floor } = useFloor();
  const { data: printJobs = [] } = usePrintJobs();
  const can = useCan();
  // E6 — commandes en attente par poste (le caissier qui tient le bar les voit ici)
  const { data: kitchen } = useKitchen('tout', can('kitchen.view'));
  const { data: uploads } = useUploadStatus();
  // E8 (règle 10) — articles sous leur seuil
  const { data: stock } = useStock(can('stock.manage'));
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const ref = useRef<HTMLDivElement>(null);

  // Les durées avancent toutes les minutes
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  // Fermer en touchant ailleurs
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  const notices: Notice[] = [];
  if (rate && !rate.isToday) {
    notices.push({
      id: 'rate',
      tone: 'accent',
      icon: <Percent size={20} aria-hidden="true" />,
      text: t('notifications.rate'),
      to: base,
    });
  }
  const low = stock?.items.filter((i) => i.belowMin) ?? [];
  if (low.length > 0) {
    notices.push({
      id: 'stock',
      tone: 'accent',
      icon: <Boxes size={20} aria-hidden="true" />,
      text: t('notifications.stock', { count: low.length, name: low[0]?.name ?? '' }),
      to: `${base}/stock`,
    });
  }
  // E16 — clôtures pas encore envoyées en ligne
  if (hasPending(uploads)) {
    notices.push({
      id: 'upload',
      tone: 'danger',
      icon: <Vault size={20} aria-hidden="true" />,
      text: t('notifications.upload', { count: uploads.pending.length }),
      ...(can('payment.take') ? { to: `${base}/cash` } : {}),
    });
  }
  // E5 — impressions qui ne sortent pas (imprimante éteinte, papier vide)
  if (printJobs.length > 0) {
    notices.push({
      id: 'print',
      tone: printJobs.some((j) => j.status === 'failed') ? 'danger' : 'accent',
      icon: <Printer size={20} aria-hidden="true" />,
      text: t('notifications.print', { count: printJobs.length }),
      ...(can('settings.manage') ? { to: `${base}/settings` } : {}),
    });
  }
  for (const station of kitchen?.stations ?? []) {
    const cards = (kitchen?.cards ?? []).filter((c) => c.prepStationId === station.id);
    if (cards.length === 0) continue;
    const serverNow = Date.parse(kitchen?.serverTime ?? '') || now.getTime();
    const late = cards.some(
      (c) => (serverNow - Date.parse(c.sentAt)) / 60_000 >= station.lateMinutes,
    );
    notices.push({
      id: `kitchen-${station.slug}`,
      tone: late ? 'danger' : 'accent',
      icon: <ChefHat size={20} aria-hidden="true" />,
      text: t('notifications.kitchen', { station: station.name, count: cards.length }),
      to: `${base}/kitchen?station=${station.slug}`,
    });
  }
  for (const x of tickets) {
    if (x.status === 'bill_requested') {
      notices.push({
        id: `bill-${x.id}`,
        tone: 'accent',
        icon: <HandCoins size={20} aria-hidden="true" />,
        text: t('notifications.bill', { name: ticketLabel(t, x, floor) }),
        to: `${base}/ticket/${x.id}`,
      });
    } else if ((now.getTime() - Date.parse(x.openedAt)) / 60_000 >= LONG_OPEN_MINUTES) {
      notices.push({
        id: `long-${x.id}`,
        tone: 'muted',
        icon: <Clock size={20} aria-hidden="true" />,
        text: t('notifications.longOpen', {
          name: ticketLabel(t, x, floor),
          time: elapsed(x.openedAt, now),
        }),
        to: `${base}/ticket/${x.id}`,
      });
    }
  }

  const count = notices.length;
  const Icon = count > 0 ? BellRing : Bell;
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className="glass-input relative flex h-11 w-11 items-center justify-center rounded-full border border-line text-ink"
        aria-label={t('notifications.title', { count })}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        data-testid="notif-bell"
      >
        <Icon size={22} aria-hidden="true" className={count > 0 ? 'fx-ring' : ''} />
        {count > 0 && (
          <span
            className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-xs font-extrabold text-on-accent"
            data-testid="notif-count"
          >
            {count}
          </span>
        )}
      </button>
      {open && (
        <div
          className="glass-panel fx-pop absolute top-full right-0 z-40 mt-2 w-80 max-w-[90vw] rounded-2xl border border-line p-3 text-left shadow-xl"
          data-testid="notif-panel"
        >
          <h2 className="mb-2 px-1 text-base font-bold">{t('notifications.heading')}</h2>
          {count === 0 && (
            <p className="px-1 py-3 text-base text-muted">{t('notifications.none')}</p>
          )}
          <ul className="flex flex-col gap-1">
            {notices.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  data-testid={`notif-${n.id.split('-')[0]}`}
                  className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-left text-base hover:bg-sunken"
                  onClick={() => {
                    setOpen(false);
                    if (n.to) void navigate(n.to);
                  }}
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                      n.tone === 'accent'
                        ? 'bg-accent-soft text-accent-ink'
                        : n.tone === 'danger'
                          ? 'bg-danger-soft text-danger-ink'
                          : 'bg-sunken text-muted'
                    }`}
                  >
                    {n.icon}
                  </span>
                  <span className="flex-1">{n.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
