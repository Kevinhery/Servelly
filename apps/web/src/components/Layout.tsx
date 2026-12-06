import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useHealth } from '../api';
import { lock } from '../auth/session';
import { useAuthStore } from '../auth/store';
import { Logo } from '../brand/Logo';
import { LanguageSwitch, ThemeSwitch } from './Switches';

function ServerStatus() {
  const { t } = useTranslation();
  const { data, isPending, isError } = useHealth();
  const state = isPending ? 'checking' : isError ? 'offline' : 'online';
  const dot = { checking: 'bg-amber-400', online: 'bg-emerald-500', offline: 'bg-red-500' }[state];
  return (
    <div className="flex items-center gap-2 text-sm" data-testid="server-status" data-state={state}>
      <span className={`inline-block h-3 w-3 rounded-full ${dot}`} aria-hidden />
      <span>{t(`status.${state}`)}</span>
      {data && (
        <span className="opacity-70">· {t('status.station', { station: data.stationId })}</span>
      )}
    </div>
  );
}

export function Layout({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  const session = useAuthStore((s) => s.session);

  return (
    <div className="flex min-h-screen flex-col bg-page text-ink">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line bg-surface px-6 py-3">
        <div className="flex items-center gap-4">
          <Logo size={36} />
          <span className="rounded-lg bg-sunken px-3 py-1 text-sm font-semibold text-muted">
            {title}
          </span>
        </div>
        <ServerStatus />
        <div className="flex flex-wrap items-center gap-3">
          {session && (
            <>
              <span className="text-base font-semibold" data-testid="current-user">
                {session.user.name}
              </span>
              <button
                type="button"
                className="flex min-h-12 items-center gap-2 rounded-xl bg-ink px-4 text-base font-semibold text-page active:scale-95"
                onClick={() => lock('manual')}
              >
                <Lock size={18} aria-hidden="true" />
                {t('auth.lock')}
              </button>
            </>
          )}
          <ThemeSwitch />
          <LanguageSwitch />
        </div>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        {children}
      </main>
    </div>
  );
}
