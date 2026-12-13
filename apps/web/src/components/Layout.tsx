import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useHealth } from '../api';
import { useAuthStore } from '../auth/store';
import { Logo } from '../brand/Logo';
import { RateChip } from '../payments/RateWidget';
import { GlobalSearch } from './GlobalSearch';
import { HeaderSlotContext } from './HeaderSlot';
import { NotificationBell } from './NotificationBell';
import { BottomNav, Sidebar } from './Sidebar';
import { LanguageSwitch, ThemeSwitch } from './Switches';
import { syncLabel, useSyncStatus } from '../sync/StationsSettings';
import { LicenceBanner } from '../licence/licence';
import { UploadBanner, UploadReminder } from '../cash/uploads';
import { UpdateBanner } from '../setup/Backups';

export function ServerStatus() {
  const { t } = useTranslation();
  const { data, isPending, isError } = useHealth();
  // E7 (F1.5) — poste secondaire : liaison avec le principal et envois en attente
  const { data: sync } = useSyncStatus();
  const link = syncLabel(sync, t);
  const state = isPending ? 'checking' : isError ? 'offline' : 'online';
  const dot = { checking: 'bg-accent', online: 'bg-success', offline: 'bg-danger' }[state];
  if (link && state === 'online') {
    const linkDot = { online: 'bg-success', pending: 'bg-accent', offline: 'bg-danger' }[
      link.state
    ];
    return (
      <div
        className="flex items-center gap-2 text-sm text-muted"
        data-testid="server-status"
        data-state={state}
        data-sync={link.state}
        title={data ? t('status.station', { station: data.stationId }) : undefined}
      >
        <span className={`inline-block h-3 w-3 shrink-0 rounded-full ${linkDot}`} aria-hidden />
        <span className="hidden lg:inline">{link.text}</span>
        {data && (
          <span className="hidden xl:inline">
            · {t('status.station', { station: data.stationId })}
          </span>
        )}
      </div>
    );
  }
  return (
    <div
      className="flex items-center gap-2 text-sm text-muted"
      data-testid="server-status"
      data-state={state}
      title={data ? t('status.station', { station: data.stationId }) : undefined}
    >
      <span className={`inline-block h-3 w-3 shrink-0 rounded-full ${dot}`} aria-hidden />
      <span className="hidden xl:inline">{t(`status.${state}`)}</span>
      {data && (
        <span className="hidden xl:inline">
          · {t('status.station', { station: data.stationId })}
        </span>
      )}
    </div>
  );
}

/**
 * Coquille de l'appli (F16.6) : menu latéral et barre du haut pour le
 * personnel connecté ; barre du haut seule ailleurs (connexion, cuisine, borne).
 */
export function Layout({
  title,
  nav = false,
  children,
}: {
  title: string;
  /** Afficher le menu latéral (profils du personnel, une fois connecté) */
  nav?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const session = useAuthStore((s) => s.session);
  const withNav = nav && !!session;
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // Le nom du profil (Caisse, Serveur…) n'apparaît plus à l'écran, seulement dans l'onglet
  useEffect(() => {
    document.title = `${title} · ${t('app.name')}`;
  }, [title, t]);

  return (
    <HeaderSlotContext.Provider value={slot}>
      <div className="flex min-h-screen bg-page text-ink">
        {withNav && <Sidebar />}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="glass-bar sticky top-0 z-30 flex flex-wrap items-center gap-3 border-b border-line px-4 py-2 lg:px-6 [&:has([data-header-slot]:not(:empty))_[data-global-search]]:hidden">
            {/* Le logo est dans le menu latéral quand il est affiché */}
            <div className={withNav ? 'md:hidden' : ''}>
              <Logo size={withNav ? 32 : 36} />
            </div>
            <div
              ref={setSlot}
              data-header-slot
              className="order-last flex w-full justify-center empty:hidden md:order-none md:w-auto md:min-w-48 md:flex-1"
            />
            {/* Recherche générale (F16.6), remplacée par celle de l'écran courant s'il en a une */}
            {withNav && (
              <div
                data-global-search
                className="order-last flex w-full justify-center md:order-none md:w-auto md:min-w-48 md:flex-1"
              >
                <GlobalSearch />
              </div>
            )}
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2 sm:gap-3">
              <ServerStatus />
              {withNav && <RateChip />}
              {withNav && <NotificationBell />}
              {session && (
                <span className="flex flex-col text-right leading-tight">
                  <span className="text-sm font-bold" data-testid="current-user">
                    {session.user.name}
                  </span>
                  <span className="text-xs font-medium text-muted">
                    {t(`roles.${session.user.role}`)}
                  </span>
                </span>
              )}
              <ThemeSwitch />
              <LanguageSwitch />
            </div>
          </header>
          {/* E15 — non activé, fin d'abonnement proche, grâce, lecture seule */}
          {withNav && <LicenceBanner />}
          {/* E16 — clôture pas encore envoyée en ligne ; rappel au gérant */}
          {withNav && <UploadBanner />}
          {withNav && <UpdateBanner />}
          {withNav && <UploadReminder />}
          <main
            className={`flex flex-1 flex-col items-center gap-4 p-4 text-center lg:p-6 ${
              withNav ? 'justify-start pb-24 md:pb-6' : 'justify-center'
            }`}
          >
            {children}
          </main>
        </div>
        {withNav && <BottomNav />}
      </div>
    </HeaderSlotContext.Provider>
  );
}
