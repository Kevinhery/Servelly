/**
 * F4.4 — « Commande prête » : le serveur qui a pris la commande est prévenu
 * sur son écran (bandeau), par une vibration et une petite sonnerie.
 */
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { create } from 'zustand';
import type { RealtimeEvent } from '@restokasa/shared';
import { BellRing, X } from '../components/icons';
import { useProfileBase } from '../components/Sidebar';

type ReadyEvent = Extract<RealtimeEvent, { type: 'kitchen.ready' }>;

interface ReadyState {
  alerts: Array<ReadyEvent & { key: number }>;
  push(e: ReadyEvent): void;
  dismiss(key: number): void;
}

let seq = 0;
export const useReadyAlerts = create<ReadyState>((set) => ({
  alerts: [],
  push: (e) => set((s) => ({ alerts: [...s.alerts, { ...e, key: ++seq }].slice(-4) })),
  dismiss: (key) => set((s) => ({ alerts: s.alerts.filter((a) => a.key !== key) })),
}));

/** Petite sonnerie à deux notes, générée sur place (aucun fichier son) */
export function chime(): void {
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.2, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.4);
    });
    window.setTimeout(() => void ctx.close(), 1000);
  } catch {
    // son indisponible : le bandeau et la vibration suffisent
  }
}

export function notifyReady(event: ReadyEvent): void {
  useReadyAlerts.getState().push(event);
  navigator.vibrate?.([200, 100, 200]);
  chime();
}

const AUTO_HIDE_MS = 60_000;

function ReadyToast({ alert }: { alert: ReadyState['alerts'][number] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const base = useProfileBase();
  const dismiss = useReadyAlerts((s) => s.dismiss);
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(alert.key), AUTO_HIDE_MS);
    return () => window.clearTimeout(timer);
  }, [alert.key, dismiss]);
  const where = alert.tableName
    ? t('order.tableTitle', { name: alert.tableName })
    : (alert.tabName ?? `${t('order.counterTitle')} ${alert.number}`);
  return (
    <div
      role="status"
      data-testid="ready-alert"
      className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-accent bg-surface px-4 py-3 text-left shadow-lg"
    >
      <BellRing className="h-5 w-5 shrink-0 text-accent-ink" aria-hidden />
      <button
        type="button"
        className="flex min-h-10 flex-1 flex-col items-start"
        onClick={() => {
          dismiss(alert.key);
          navigate(`${base}/ticket/${alert.ticketId}`);
        }}
      >
        <span className="text-sm font-bold">{t('kitchen.readyTitle', { where })}</span>
        {alert.station && (
          <span className="text-xs text-muted">
            {t('kitchen.readyFrom', { station: alert.station })}
          </span>
        )}
      </button>
      <button
        type="button"
        aria-label={t('catalog.close')}
        className="inline-flex h-10 w-10 items-center justify-center rounded-xl hover:bg-sunken"
        onClick={() => dismiss(alert.key)}
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

/** Pile des bandeaux « commande prête », en bas de l'écran */
export function ReadyAlerts() {
  const alerts = useReadyAlerts((s) => s.alerts);
  if (alerts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 md:bottom-6">
      {alerts.map((a) => (
        <ReadyToast key={a.key} alert={a} />
      ))}
    </div>
  );
}
