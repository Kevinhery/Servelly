/**
 * E7 (règle 10, F1.5) — état du multiposte : indicateur dans la barre du haut
 * et liste des postes de caisse (Paramètres) avec l'heure de leur dernier envoi.
 */
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { syncStatusSchema, type SyncStatus } from '@restokasa/shared';
import { api } from '../api';
import { cardCls } from '../catalog/ui';
import { Vault } from '../components/icons';

export const SYNC_KEY = ['sync', 'status'] as const;

export function useSyncStatus() {
  return useQuery({
    queryKey: SYNC_KEY,
    queryFn: async () => syncStatusSchema.parse(await api('/api/sync/status')),
    refetchInterval: 5_000,
    retry: false,
  });
}

function time(iso: string | null, locale: string): string | null {
  return iso ? new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : null;
}

/** Texte court de l'indicateur réseau (barre du haut) */
export function syncLabel(
  s: SyncStatus | undefined,
  t: TFunction,
): { text: string; state: 'online' | 'offline' | 'pending' } | null {
  if (!s || s.role !== 'secondary') return null;
  if (!s.connected) {
    return {
      text: `${t('sync.secondaryOffline')}${s.pending > 0 ? ` · ${t('sync.pending', { count: s.pending })}` : ''}`,
      state: 'offline',
    };
  }
  return {
    text: s.pending > 0 ? t('sync.pending', { count: s.pending }) : t('sync.secondaryOnline'),
    state: s.pending > 0 ? 'pending' : 'online',
  };
}

export function StationsSettings() {
  const { t, i18n } = useTranslation();
  const { data } = useSyncStatus();
  if (!data || data.role !== 'principal' || data.stations.length < 2) return null;
  return (
    <section className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="settings-stations">
      <h3 className="flex items-center gap-2 text-lg font-bold">
        <Vault className="h-5 w-5" aria-hidden />
        {t('sync.stations')}
      </h3>
      <p className="text-sm text-muted">{t('sync.stationsHint')}</p>
      <ul className="divide-y divide-line">
        {data.stations.map((s) => (
          <li key={s.stationId} className="flex flex-wrap items-center gap-3 py-2" data-testid="station-row">
            <span
              className={`inline-block h-3 w-3 rounded-full ${s.online ? 'bg-success' : 'bg-danger'}`}
              aria-hidden
            />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="font-semibold">
                {s.stationId} · {s.name}
              </span>
              <span className="text-xs text-muted">
                {s.role === 'principal'
                  ? t('sync.principal')
                  : t('sync.seen', { time: time(s.lastSeenAt, i18n.language) ?? t('sync.never') })}
                {s.pending > 0 ? ` · ${t('sync.pending', { count: s.pending })}` : ''}
              </span>
            </div>
            <span className={`text-sm font-semibold ${s.online ? 'text-success-ink' : 'text-danger-ink'}`}>
              {t(s.online ? 'sync.online' : 'sync.offline')}
            </span>
          </li>
        ))}
      </ul>
      {data.conflicts > 0 && (
        <p className="text-sm text-danger-ink">{t('sync.conflicts', { count: data.conflicts })}</p>
      )}
    </section>
  );
}
