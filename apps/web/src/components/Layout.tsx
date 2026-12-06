import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useHealth } from '../api';
import { lock } from '../auth/session';
import { useAuthStore } from '../auth/store';
import { LANGUAGES } from '../i18n';
import { useUiStore } from '../store';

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

const toggleBtn =
  'min-h-12 min-w-12 rounded-xl px-4 text-base font-medium border border-stone-300 dark:border-stone-600 ' +
  'aria-pressed:bg-orange-700 aria-pressed:text-white aria-pressed:border-orange-700';

export function Layout({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  const { theme, setTheme, language, setLanguage } = useUiStore();
  const session = useAuthStore((s) => s.session);

  return (
    <div className="flex min-h-screen flex-col bg-stone-50 text-stone-900 dark:bg-stone-900 dark:text-stone-100">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 px-6 py-3 dark:border-stone-700">
        <div className="flex items-center gap-4">
          <h1
            className="text-2xl font-bold text-orange-700 dark:text-orange-400"
            data-testid="app-title"
          >
            {t('app.name')}
          </h1>
          <span className="rounded-lg bg-stone-200 px-3 py-1 text-sm font-medium dark:bg-stone-700">
            {title}
          </span>
        </div>
        <ServerStatus />
        <div className="flex flex-wrap items-center gap-2">
          {session && (
            <>
              <span className="text-base font-medium" data-testid="current-user">
                {session.user.name}
              </span>
              <button
                type="button"
                className={`${toggleBtn} bg-stone-800 text-white dark:bg-stone-200 dark:text-stone-900`}
                onClick={() => lock('manual')}
              >
                {t('auth.lock')}
              </button>
            </>
          )}
          <div role="group" aria-label={t('settings.theme')} className="flex gap-1">
            {(['light', 'dark'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={toggleBtn}
                aria-pressed={theme === value}
                onClick={() => setTheme(value)}
              >
                {t(`settings.${value}`)}
              </button>
            ))}
          </div>
          <div role="group" aria-label={t('settings.language')} className="flex gap-1">
            {LANGUAGES.map((value) => (
              <button
                key={value}
                type="button"
                className={toggleBtn}
                aria-pressed={language === value}
                onClick={() => setLanguage(value)}
              >
                {value.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
        {children}
      </main>
    </div>
  );
}
