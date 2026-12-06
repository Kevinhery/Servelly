import { create } from 'zustand';
import type { LoginResponse, PermissionKey } from '@restokasa/shared';

const KEY = 'restokasa.session';

// La session est gardée le temps de l'onglet (perdue à la fermeture : sécurité)
function load(): LoginResponse | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as LoginResponse) : null;
  } catch {
    return null;
  }
}

function save(session: LoginResponse | null): void {
  try {
    if (session) sessionStorage.setItem(KEY, JSON.stringify(session));
    else sessionStorage.removeItem(KEY);
  } catch {
    // stockage indisponible : la session reste en mémoire seulement
  }
}

export type LockReason = 'idle' | 'expired' | 'manual' | null;

interface AuthState {
  session: LoginResponse | null;
  /** Pourquoi l'écran a été verrouillé (message affiché sur l'écran de connexion) */
  lockReason: LockReason;
  setSession(session: LoginResponse): void;
  clear(reason: LockReason): void;
}

export const useAuthStore = create<AuthState>((set) => ({
  session: load(),
  lockReason: null,
  setSession(session) {
    save(session);
    set({ session, lockReason: null });
  },
  clear(reason) {
    save(null);
    set({ session: null, lockReason: reason });
  },
}));

/** L'utilisateur connecté a-t-il ce droit ? (l'interface masque ; le serveur décide) */
export function useCan(): (key: PermissionKey) => boolean {
  const permissions = useAuthStore((s) => s.session?.permissions ?? []);
  return (key) => permissions.includes(key);
}
