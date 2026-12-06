import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { approveResponseSchema, type LoginUser, type PermissionKey } from '@restokasa/shared';
import { api, PermissionRequiredError } from '../api';
import { PinPad } from '../components/PinPad';
import { ROLE_COLORS, useAuthErrorText, useLoginUsers } from './LoginScreen';
import { useAuthStore } from './store';

/**
 * F12.3 — fenêtre « Validation responsable », réutilisable par toute action
 * protégée. Un utilisateur qui a le droit saisit son PIN ; le serveur renvoie
 * un jeton à usage unique, valable 2 minutes, pour cette seule action.
 */

interface PendingRequest {
  permission: PermissionKey;
  resolve(token: string | null): void;
}

const useApprovalStore = create<{ pending: PendingRequest | null }>(() => ({ pending: null }));

/** Ouvre la fenêtre et attend le jeton (ou null si l'utilisateur annule). */
export function requestApproval(permission: PermissionKey): Promise<string | null> {
  return new Promise((resolve) => {
    useApprovalStore.setState({ pending: { permission, resolve } });
  });
}

/**
 * Exécute une action protégée : si le serveur répond qu'un droit manque,
 * demande la validation d'un responsable puis réessaie une fois.
 * Renvoie null si la validation a été annulée.
 */
export async function withApproval<T>(
  action: (approvalToken?: string) => Promise<T>,
): Promise<T | null> {
  try {
    return await action();
  } catch (err) {
    if (!(err instanceof PermissionRequiredError)) throw err;
    const token = await requestApproval(err.permission);
    return token ? action(token) : null;
  }
}

export function ApprovalDialog() {
  const { t } = useTranslation();
  const pending = useApprovalStore((s) => s.pending);
  const me = useAuthStore((s) => s.session?.user.id);
  const users = useLoginUsers();
  const errorText = useAuthErrorText();
  const [approver, setApprover] = useState<LoginUser | null>(null);
  const [pin, setPin] = useState('');

  const approve = useMutation({
    mutationFn: async (vars: { userId: string; pin: string; permission: PermissionKey }) =>
      approveResponseSchema.parse(await api('/api/auth/approve', { method: 'POST', body: vars })),
    onSettled: () => setPin(''),
  });

  if (!pending) return null;

  const close = (token: string | null) => {
    pending.resolve(token);
    useApprovalStore.setState({ pending: null });
    setApprover(null);
    setPin('');
    approve.reset();
  };

  const submit = () => {
    if (!approver || pin.length < 4) return;
    approve.mutate(
      { userId: approver.id, pin, permission: pending.permission },
      { onSuccess: (res) => close(res.approvalToken) },
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="approval-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="flex max-h-full w-full max-w-xl flex-col items-center gap-5 overflow-auto rounded-3xl bg-stone-50 p-6 text-stone-900 shadow-xl dark:bg-stone-900 dark:text-stone-100">
        <h2 id="approval-title" className="text-2xl font-bold">
          {t('approval.title')}
        </h2>
        <p className="text-center text-lg">
          {t('approval.explain', {
            action: t(`permissions.${pending.permission.replace(/\./g, '_')}`),
          })}
        </p>

        {!approver ? (
          <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3">
            {users.data
              ?.filter((u) => u.id !== me)
              .map((u) => (
                <button
                  key={u.id}
                  type="button"
                  data-testid={`approver-tile-${u.name}`}
                  className={`${ROLE_COLORS[u.role]} min-h-20 rounded-2xl p-3 text-lg font-semibold text-white active:scale-95`}
                  onClick={() => setApprover(u)}
                >
                  {u.name}
                </button>
              ))}
          </div>
        ) : (
          <>
            <p className="text-xl font-semibold">{t('auth.enterPin', { name: approver.name })}</p>
            <PinPad value={pin} onChange={setPin} onSubmit={submit} disabled={approve.isPending} />
          </>
        )}

        {approve.isError && (
          <p role="alert" className="text-lg font-medium text-red-600 dark:text-red-400">
            {errorText(approve.error)}
          </p>
        )}

        <button
          type="button"
          className="min-h-12 rounded-xl border border-stone-300 px-6 text-lg dark:border-stone-600"
          onClick={() => close(null)}
        >
          {t('approval.cancel')}
        </button>
      </div>
    </div>
  );
}
