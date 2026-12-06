import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useHealth } from '../api';
import { useAuthStore } from '../auth/store';
import { Logo } from '../brand/Logo';
import { RateChip } from '../payments/RateWidget';
import { HeaderSlotContext } from './HeaderSlot';
import { BottomNav, Sidebar } from './Sidebar';
import { LanguageSwitch, ThemeSwitch } from './Switches';

function ServerStatus() {
  const { t } = useTranslation();
  const { data, isPending, isError } = useHealth();
  const state = isPending ? 'checking' : isError ? 'offline' : 'online';
  const dot = { checking: 'bg-amber-400', online: 'bg-emerald-500', offline: 'bg-red-500' }[state];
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

  return (
    <HeaderSlotContext.Provider value={slot}>
      <div className="flex min-h-screen bg-page text-ink">
        {withNav && <Sidebar />}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-line bg-surface px-4 py-3 lg:px-6">
            {/* Le logo est dans le menu latéral quand il est affiché */}
            <div className={withNav ? 'md:hidden' : ''}>
              <Logo size={withNav ? 32 : 36} />
            </div>
            <span className="hidden rounded-lg bg-sunken px-3 py-1 text-sm font-semibold text-muted sm:inline">
              {title}
            </span>
            <div
              ref={setSlot}
              className="order-last flex w-full justify-center empty:hidden md:order-none md:w-auto md:min-w-48 md:flex-1"
            />
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2 sm:gap-3">
              <ServerStatus />
              {withNav && <RateChip />}
              {session && (
                <span className="flex flex-col text-right leading-tight">
                  <span className="text-base font-bold" data-testid="current-user">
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
