import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  loginResponseSchema,
  punchResponseSchema,
  type PunchResponse,
  loginUserSchema,
  type LoginRequest,
  type LoginUser,
} from '@restokasa/shared';
import { api, ApiError, useHealth } from '../api';
import { PIN_LENGTH, PinPad } from '../components/PinPad';
import { Logo } from '../brand/Logo';
import { ServerStatus } from '../components/Layout';
import { MODULE_ICONS } from '../components/Sidebar';
import { roleInModule } from '../components/nav';
import { LanguageSwitch, ThemeSwitch } from '../components/Switches';
import { useModuleVisible } from '../licence/licence';
import { useUiStore } from '../store';
import { useAuthStore } from './store';

/** Couleur de la tuile selon le rôle, pour se repérer d'un coup d'œil. */
export const ROLE_COLORS: Record<LoginUser['role'], string> = {
  owner: 'bg-primary',
  cashier: 'bg-success',
  waiter: 'bg-tile-sky',
  kitchen: 'bg-tile-rose',
  storekeeper: 'bg-tile-violet',
  kiosk: 'bg-brand-slate',
  receptionist: 'bg-tile-teal',
  housekeeping: 'bg-tile-amber',
};

export function useLoginUsers() {
  return useQuery({
    queryKey: ['auth', 'users'],
    queryFn: async () => loginUserSchema.array().parse(await api('/api/auth/users')),
  });
}

/** Message lisible pour une erreur de connexion (clés i18n du serveur). */
export function useAuthErrorText() {
  const { t, i18n } = useTranslation();
  return (err: unknown): string => {
    if (!(err instanceof ApiError)) return t('errors.internal');
    const details = (err.details ?? {}) as { remainingAttempts?: number; lockedUntil?: string };
    if (err.messageKey === 'auth.invalidPin' && details.remainingAttempts !== undefined) {
      return t('auth.invalidPinRemaining', { count: details.remainingAttempts });
    }
    if (err.messageKey === 'auth.locked' && details.lockedUntil) {
      const time = new Date(details.lockedUntil).toLocaleTimeString(i18n.language, {
        hour: '2-digit',
        minute: '2-digit',
      });
      return t('auth.lockedUntil', { time });
    }
    return t(err.messageKey);
  };
}

/** « 8 h 05 » */
const formatMinutes = (m: number) => `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;

/** Initiales d'un nom : « Marie Kabila » → « MK ». */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')
  ).toUpperCase();
}

/** Pastille ronde aux initiales, teinte selon le rôle. */
function Avatar({ user, size = 'md' }: { user: LoginUser; size?: 'md' | 'lg' }) {
  const dim = size === 'lg' ? 'h-14 w-14 text-lg' : 'h-10 w-10 text-sm';
  return (
    <span
      aria-hidden="true"
      className={`${ROLE_COLORS[user.role]} ${dim} flex shrink-0 items-center justify-center rounded-full font-extrabold text-white`}
    >
      {initials(user.name)}
    </span>
  );
}

/**
 * Tuiles des modules (F16.5) : elles choisissent le module de départ.
 * Table, Bar et Stay (E18) ; seuls les modules sous licence apparaissent (E15).
 */
function ModuleTiles() {
  const { t } = useTranslation();
  const { module, setModule } = useUiStore();
  // E15 (F17.5) — seuls les modules sous licence apparaissent
  const visible = useModuleVisible();
  const shown = (['table', 'bar', 'stay'] as const).filter((m) => visible(m));
  return (
    <div
      role="group"
      aria-label={t('modules.choose')}
      className={`grid gap-2 ${shown.length >= 3 ? 'grid-cols-3' : 'grid-cols-2'}`}
    >
      {shown.map((m) => {
        const Icon = MODULE_ICONS[m];
        return (
          <button
            key={m}
            type="button"
            aria-pressed={m === module}
            data-testid={`login-module-${m}`}
            onClick={() => setModule(m)}
            className="flex min-h-20 flex-col items-start justify-between gap-1.5 rounded-xl border-2 border-line bg-surface p-3 text-left shadow-sm transition-colors disabled:opacity-50 aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary"
          >
            <Icon size={22} aria-hidden="true" />
            <span className="flex flex-col leading-tight">
              <span className="text-xs font-semibold opacity-80">{t('app.name')}</span>
              <span className="text-sm font-extrabold">{t(`modules.${m}`)}</span>
              <span className="text-xs opacity-80">{t(`login.moduleHint.${m}`)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Écran de connexion (F12.1, F16.5) d'après la maquette : à gauche le logo,
 * le slogan et les modules ; à droite la carte « Qui êtes-vous ? ». On touche
 * son nom, puis on tape son PIN. Un badge passé dans le lecteur (qui se
 * comporte comme un clavier) connecte directement. Aucun besoin d'Internet.
 */
export function LoginScreen({ title }: { title?: string }) {
  // F17.15 — démonstration publique en ligne : les codes sont affichés
  const publicDemo = useHealth().data?.publicDemo === true;
  const { t, i18n } = useTranslation();
  // Le nom du profil n'est plus affiché à l'écran, seulement dans l'onglet
  useEffect(() => {
    document.title = title ? `${title} · ${t('app.name')}` : t('app.name');
  }, [title, t]);
  const users = useLoginUsers();
  const setSession = useAuthStore((s) => s.setSession);
  const lockReason = useAuthStore((s) => s.lockReason);
  const errorText = useAuthErrorText();
  const [selected, setSelected] = useState<LoginUser | null>(null);
  const [pin, setPin] = useState('');
  const module = useUiStore((s) => s.module);
  const [showOthers, setShowOthers] = useState(false);
  // Toucher un autre module replie de nouveau les « autres utilisateurs »
  useEffect(() => setShowOthers(false), [module]);
  // L'équipe du module choisi d'abord (le gérant en tête), les autres repliés
  const all = users.data ?? [];
  const team = all
    .filter((u) => roleInModule(u.role, module))
    .sort((a, b) => Number(b.role === 'owner') - Number(a.role === 'owner'));
  const others = all.filter((u) => !roleInModule(u.role, module));
  const tile = (u: LoginUser) => (
    <button
      key={u.id}
      type="button"
      data-testid={`user-tile-${u.name}`}
      className="flex min-h-14 items-center gap-2.5 rounded-xl border border-line bg-page p-2 text-left transition-colors hover:border-primary active:scale-95"
      onClick={() => {
        login.reset();
        punch.reset();
        setPunched(null);
        setSelected(u);
      }}
    >
      <Avatar user={u} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-bold">{u.name}</span>
        <span className="text-xs text-muted">{t(`roles.${u.role}`)}</span>
      </span>
    </button>
  );

  const login = useMutation({
    mutationFn: async (body: LoginRequest) =>
      loginResponseSchema.parse(await api('/api/auth/login', { method: 'POST', body })),
    onSuccess: (session) => setSession(session),
    onSettled: () => setPin(''),
  });

  // Lecteur de badge : suite de caractères terminée par Entrée, hors saisie du PIN
  const badgeBuffer = useRef('');
  useEffect(() => {
    if (selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        const code = badgeBuffer.current;
        badgeBuffer.current = '';
        if (code.length >= 4) login.mutate({ badge: code });
      } else if (e.key.length === 1) {
        badgeBuffer.current = (badgeBuffer.current + e.key).slice(-64);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, login]);

  // F12.5 — pointer son arrivée ou son départ sans ouvrir la caisse
  const [mode, setMode] = useState<'login' | 'punch'>('login');
  const [punched, setPunched] = useState<PunchResponse | null>(null);
  const punch = useMutation({
    mutationFn: async (body: LoginRequest) =>
      punchResponseSchema.parse(await api('/api/auth/punch', { method: 'POST', body })),
    onSuccess: (r) => {
      setPunched(r);
      setSelected(null);
      setMode('login');
    },
    onSettled: () => setPin(''),
  });
  // Le message du pointage s'efface tout seul
  useEffect(() => {
    if (!punched) return;
    const id = window.setTimeout(() => setPunched(null), 10_000);
    return () => window.clearTimeout(id);
  }, [punched]);
  const submitPin = () => {
    if (!selected || pin.length !== PIN_LENGTH) return;
    if (mode === 'punch') punch.mutate({ userId: selected.id, pin });
    else login.mutate({ userId: selected.id, pin });
  };
  const failure = mode === 'punch' ? punch : login;

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-page text-ink">
      {/* Formes décoratives ambre de la maquette, discrètes en mode sombre */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-24 h-72 w-72 rounded-full bg-accent opacity-20 dark:opacity-10"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-32 -bottom-32 h-96 w-96 rounded-full bg-accent opacity-15 dark:opacity-10"
      />

      <header className="relative z-10 flex flex-wrap items-center gap-3 px-4 py-2 lg:px-8">
        <div className="ml-auto flex flex-wrap items-center gap-2 sm:gap-3">
          <ServerStatus />
          <ThemeSwitch />
          <LanguageSwitch />
        </div>
      </header>

      <main className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 items-center gap-6 px-4 pb-4 lg:grid-cols-[1fr_minmax(0,26rem)] lg:gap-14 lg:px-8">
        <section className="flex flex-col gap-4">
          <Logo size={44} />
          <h1 className="text-3xl leading-tight font-extrabold tracking-tight lg:text-4xl">
            {t('login.headlineStart')}{' '}
            <span className="text-accent-ink">{t('login.headlineHighlight')}</span>
          </h1>
          <p className="max-w-lg text-base text-muted">{t('login.intro')}</p>
          <ModuleTiles />
        </section>

        <section
          className="flex flex-col items-center gap-3 rounded-3xl border border-line bg-surface p-5 shadow-xl lg:p-6"
          data-testid="login-card"
        >
          {publicDemo && (
            <div
              className="w-full rounded-2xl border border-accent bg-accent-soft px-4 py-3 text-sm text-ink"
              data-testid="public-demo-codes"
            >
              <p className="font-bold">{t('login.publicDemo.title')}</p>
              <p className="mt-1">{t('login.publicDemo.codes')}</p>
            </div>
          )}
          {lockReason && !login.isError && (
            <p className="w-full rounded-xl bg-accent-soft px-4 py-2 text-center text-ink">
              {t(`auth.lockReason.${lockReason}`)}
            </p>
          )}

          {!selected ? (
            <>
              {punched && (
                <p
                  role="status"
                  className="w-full rounded-xl bg-success-soft px-4 py-2.5 text-center font-semibold text-success-ink"
                  data-testid="login-punch-done"
                >
                  {t(punched.kind === 'in' ? 'login.punch.doneIn' : 'login.punch.doneOut', {
                    name: punched.name,
                    time: new Date(punched.at).toLocaleTimeString(i18n.language, {
                      hour: '2-digit',
                      minute: '2-digit',
                    }),
                  })}
                  {punched.minutes !== null &&
                    ` · ${t('login.punch.worked', { hours: formatMinutes(punched.minutes) })}`}
                </p>
              )}
              <div className="flex w-full flex-col gap-1">
                <h2 className="text-2xl font-extrabold">{t('auth.whoAreYou')}</h2>
                <p className="text-sm text-muted">{t('login.pickName')}</p>
              </div>
              <p
                className="w-full text-xs font-semibold tracking-wide text-accent-ink uppercase"
                data-testid="login-team-title"
              >
                {t(`login.team.${module}`)}
              </p>
              <div
                className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2"
                data-testid="login-team"
              >
                {team.map(tile)}
              </div>
              {others.length > 0 && (
                <div className="flex w-full flex-col gap-2">
                  <button
                    type="button"
                    aria-expanded={showOthers}
                    data-testid="login-others-toggle"
                    className="min-h-10 self-start rounded-xl px-2 text-sm font-semibold text-muted underline hover:text-ink"
                    onClick={() => setShowOthers(!showOthers)}
                  >
                    {showOthers
                      ? t('login.hideOthers')
                      : t('login.showOthers', { count: others.length })}
                  </button>
                  {showOthers && (
                    <div
                      className="grid w-full grid-cols-1 gap-2 opacity-80 sm:grid-cols-2"
                      data-testid="login-others"
                    >
                      {others.map(tile)}
                    </div>
                  )}
                </div>
              )}
              <p className="text-sm text-muted">{t('auth.badgeHint')}</p>
            </>
          ) : (
            <>
              <Avatar user={selected} size="lg" />
              <div
                role="radiogroup"
                aria-label={t('login.punch.choose')}
                className="grid w-full grid-cols-2 gap-1 rounded-xl bg-sunken p-1"
              >
                {(['login', 'punch'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    data-testid={`login-mode-${m}`}
                    onClick={() => {
                      setMode(m);
                      login.reset();
                      punch.reset();
                    }}
                    className="min-h-10 rounded-lg px-2 text-sm font-semibold text-muted aria-checked:bg-surface aria-checked:text-ink aria-checked:shadow-sm"
                  >
                    {t(`login.punch.mode.${m}`)}
                  </button>
                ))}
              </div>
              <h2 className="text-center text-lg font-extrabold">
                {mode === 'punch'
                  ? t('login.punch.enterPin', { name: selected.name })
                  : t('auth.enterPin', { name: selected.name })}
              </h2>
              <PinPad
                value={pin}
                onChange={setPin}
                onSubmit={submitPin}
                disabled={login.isPending || punch.isPending}
              />
              <button
                type="button"
                className="min-h-10 rounded-xl px-5 text-sm font-semibold text-muted underline hover:text-ink"
                onClick={() => {
                  setSelected(null);
                  setPin('');
                  setMode('login');
                  login.reset();
                  punch.reset();
                }}
              >
                {t('auth.back')}
              </button>
            </>
          )}

          {failure.isError && (
            <p
              role="alert"
              className="text-base font-medium text-danger-ink"
              data-testid="login-error"
            >
              {errorText(failure.error)}
            </p>
          )}
        </section>
      </main>

      <footer className="relative z-10 px-4 pb-3 text-center text-xs text-muted">
        {t('login.offline')}
      </footer>
    </div>
  );
}
