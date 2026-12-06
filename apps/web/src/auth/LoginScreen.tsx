import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  loginResponseSchema,
  loginUserSchema,
  type LoginRequest,
  type LoginUser,
} from '@restokasa/shared';
import { api, ApiError } from '../api';
import { PinPad } from '../components/PinPad';
import { useAuthStore } from './store';

/** Couleur de la tuile selon le rôle, pour se repérer d'un coup d'œil. */
export const ROLE_COLORS: Record<LoginUser['role'], string> = {
  owner: 'bg-orange-700',
  cashier: 'bg-emerald-700',
  waiter: 'bg-sky-700',
  kitchen: 'bg-rose-700',
  storekeeper: 'bg-violet-700',
  kiosk: 'bg-stone-600',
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

/**
 * Écran de connexion (F12.1) : on touche son nom, puis on tape son PIN.
 * Un badge passé dans le lecteur (qui se comporte comme un clavier) connecte
 * directement.
 */
export function LoginScreen() {
  const { t } = useTranslation();
  const users = useLoginUsers();
  const setSession = useAuthStore((s) => s.setSession);
  const lockReason = useAuthStore((s) => s.lockReason);
  const errorText = useAuthErrorText();
  const [selected, setSelected] = useState<LoginUser | null>(null);
  const [pin, setPin] = useState('');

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

  const submitPin = () => {
    if (selected && pin.length >= 4) login.mutate({ userId: selected.id, pin });
  };

  return (
    <div className="flex w-full max-w-3xl flex-col items-center gap-6">
      {lockReason && !login.isError && (
        <p className="rounded-xl bg-amber-100 px-4 py-2 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
          {t(`auth.lockReason.${lockReason}`)}
        </p>
      )}

      {!selected ? (
        <>
          <h2 className="text-3xl font-bold">{t('auth.whoAreYou')}</h2>
          <div className="grid w-full grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
            {users.data?.map((u) => (
              <button
                key={u.id}
                type="button"
                data-testid={`user-tile-${u.name}`}
                className={`${ROLE_COLORS[u.role]} flex min-h-28 flex-col items-center justify-center gap-1 rounded-2xl p-4 text-white shadow active:scale-95`}
                onClick={() => {
                  login.reset();
                  setSelected(u);
                }}
              >
                <span className="text-xl font-semibold">{u.name}</span>
                <span className="text-sm opacity-80">{t(`roles.${u.role}`)}</span>
              </button>
            ))}
          </div>
          <p className="text-sm opacity-60">{t('auth.badgeHint')}</p>
        </>
      ) : (
        <>
          <h2 className="text-3xl font-bold">{t('auth.enterPin', { name: selected.name })}</h2>
          <PinPad value={pin} onChange={setPin} onSubmit={submitPin} disabled={login.isPending} />
          <button
            type="button"
            className="min-h-12 rounded-xl px-6 text-lg underline"
            onClick={() => {
              setSelected(null);
              setPin('');
              login.reset();
            }}
          >
            {t('auth.back')}
          </button>
        </>
      )}

      {login.isError && (
        <p
          role="alert"
          className="text-lg font-medium text-red-600 dark:text-red-400"
          data-testid="login-error"
        >
          {errorText(login.error)}
        </p>
      )}
    </div>
  );
}
