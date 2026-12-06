/**
 * Écran cuisine / bar (E6 : F1.3, F4.1, F4.3, F4.4).
 *
 * Une carte par addition et par poste, les plus anciennes d'abord. Le
 * minuteur part de l'envoi : orange au seuil « attention » du poste, rouge
 * au seuil « retard ». « Prêt » retire la carte et prévient le serveur.
 * Les cartes arrivent en temps réel (événement `kitchen.changed`).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { kitchenResponseSchema, type KitchenCard, type KitchenStation } from '@restokasa/shared';
import { api } from '../api';
import { useErrorText } from '../catalog/ui';
import { Check, ChefHat } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { KITCHEN_KEY } from '../realtime';

export function useKitchen(station: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...KITCHEN_KEY, station],
    queryFn: async () =>
      kitchenResponseSchema.parse(await api(`/api/kitchen?station=${encodeURIComponent(station)}`)),
    // Filet de sécurité si le temps réel est coupé
    refetchInterval: 30_000,
  });
}

/** Minutes écoulées depuis l'envoi, avec l'heure du serveur comme référence */
function minutesSince(sentAt: string, now: number): number {
  return Math.max(0, Math.floor((now - new Date(sentAt).getTime()) / 60_000));
}

type Level = 'ok' | 'warn' | 'late';

function levelOf(minutes: number, station: KitchenStation | undefined): Level {
  if (!station) return 'ok';
  if (minutes >= station.lateMinutes) return 'late';
  if (minutes >= station.warnMinutes) return 'warn';
  return 'ok';
}

const LEVEL_CLS: Record<Level, string> = {
  ok: 'border-line',
  warn: 'border-accent ring-2 ring-accent/40',
  late: 'border-danger ring-2 ring-danger/50',
};
const TIMER_CLS: Record<Level, string> = {
  ok: 'bg-sunken text-ink',
  warn: 'bg-accent text-ink',
  late: 'bg-danger text-white',
};

function Card({
  card,
  station,
  now,
  showStation,
}: {
  card: KitchenCard;
  station: KitchenStation | undefined;
  now: number;
  showStation: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const ready = useMutation({
    mutationFn: () =>
      api('/api/kitchen/ready', {
        method: 'POST',
        body: { ticketId: card.ticketId, prepStationId: card.prepStationId },
      }),
    onSettled: () => qc.invalidateQueries({ queryKey: KITCHEN_KEY }),
  });
  const minutes = minutesSince(card.sentAt, now);
  const level = levelOf(minutes, station);
  const title = card.tableName
    ? t('order.tableTitle', { name: card.tableName })
    : (card.tabName ?? `${t('order.counterTitle')} ${card.number}`);
  return (
    <article
      data-testid="kitchen-card"
      data-level={level}
      className={`flex flex-col gap-3 rounded-2xl border bg-surface p-4 text-left shadow-sm ${LEVEL_CLS[level]}`}
    >
      <header className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="truncate text-lg font-extrabold">{title}</h3>
          <p className="text-xs text-muted">
            {t('kitchen.cardMeta', { number: card.number, waiter: card.waiterName })}
            {showStation && station ? ` · ${station.name}` : ''}
          </p>
        </div>
        <span
          data-testid="kitchen-timer"
          className={`shrink-0 rounded-lg px-2 py-1 text-sm font-bold tabular-nums ${TIMER_CLS[level]}`}
        >
          {t('kitchen.minutes', { count: minutes })}
        </span>
      </header>
      <ul className="flex flex-1 flex-col gap-2">
        {card.lines.map((l) => (
          <li key={l.lineId} className="flex flex-col">
            <span className="text-base font-semibold">
              <span className="tabular-nums">{l.quantity} ×</span> {l.name}
            </span>
            {l.modifiers.length > 0 && (
              <span className="text-sm text-muted">{l.modifiers.join(', ')}</span>
            )}
            {l.comment && (
              <span className="text-sm font-semibold text-danger-ink">« {l.comment} »</span>
            )}
          </li>
        ))}
      </ul>
      {ready.isError && (
        <p role="alert" className="text-sm text-danger-ink">
          {errorText(ready.error)}
        </p>
      )}
      <button
        type="button"
        data-testid="kitchen-ready"
        disabled={ready.isPending}
        onClick={() => ready.mutate()}
        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-success px-4 text-base font-bold text-white transition-transform active:scale-[0.97] disabled:opacity-50"
      >
        <Check className="h-4 w-4" aria-hidden />
        {t('kitchen.ready')}
      </button>
    </article>
  );
}

export function KitchenPage({
  station,
  onStation,
}: {
  /** Adresse courte du poste (`tout` = tous les postes) */
  station: string;
  onStation: (slug: string) => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { data, error, isPending } = useKitchen(station);
  // Horloge locale recalée sur celle du serveur (les minuteurs restent justes)
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (data) setOffset(new Date(data.serverTime).getTime() - Date.now());
  }, [data]);
  useEffect(() => {
    const timer = window.setInterval(() => setTick(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const now = tick + offset;
  const stations = data?.stations ?? [];
  const chips = [{ slug: 'tout', name: t('kitchen.allStations') }, ...stations];

  return (
    <div className="flex w-full max-w-7xl flex-col gap-4" data-testid="kitchen-page">
      <PageHeader
        icon={ChefHat}
        title={data?.station?.name ?? t('kitchen.title')}
        subtitle={t('kitchen.subtitle', { count: data?.cards.length ?? 0 })}
      />
      <nav className="flex flex-wrap gap-2" aria-label={t('kitchen.stations')}>
        {chips.map((c) => (
          <button
            key={c.slug}
            type="button"
            data-testid={`kitchen-station-${c.slug}`}
            aria-pressed={station === c.slug}
            onClick={() => onStation(c.slug)}
            className={`inline-flex min-h-10 items-center rounded-full border px-4 text-sm font-semibold ${
              station === c.slug
                ? 'border-primary bg-primary text-on-primary'
                : 'border-line-strong bg-surface hover:bg-sunken'
            }`}
          >
            {c.name}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert" className="text-left text-sm text-danger-ink">
          {errorText(error)}
        </p>
      )}
      {isPending ? (
        <p className="text-muted">{t('catalog.loading')}</p>
      ) : data && data.cards.length === 0 ? (
        <p className="py-16 text-lg text-muted" data-testid="kitchen-empty">
          {t('kitchen.empty')}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {data?.cards.map((c) => (
            <Card
              key={`${c.ticketId}-${c.prepStationId ?? 'none'}`}
              card={c}
              station={stations.find((s) => s.id === c.prepStationId)}
              now={now}
              showStation={!data.station}
            />
          ))}
        </div>
      )}
    </div>
  );
}
