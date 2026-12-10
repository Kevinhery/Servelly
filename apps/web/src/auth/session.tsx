import { useEffect, type ReactNode } from 'react';
import { Navigate } from 'react-router';
import { useNeedsSetup } from '../sync/SetupPage';
import { useHealth } from '../api';
import { api } from '../api';
import { useRealtime } from '../realtime';
import { LoginScreen } from './LoginScreen';
import { useAuthStore, type LockReason } from './store';

/** Ferme la session côté serveur (sans bloquer si le serveur ne répond pas). */
export function lock(reason: LockReason): void {
  void api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  useAuthStore.getState().clear(reason);
}

/**
 * F12.1 — verrouillage automatique après inactivité. Le délai vient des
 * réglages de l'établissement ; le serveur ferme aussi la session de son côté.
 */
export function useIdleLock(): void {
  const seconds = useAuthStore((s) => s.session?.autoLockSeconds);
  useEffect(() => {
    if (!seconds) return;
    let timer = window.setTimeout(() => lock('idle'), seconds * 1000);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => lock('idle'), seconds * 1000);
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [seconds]);
}

/** Affiche l'écran de connexion tant que personne n'est connecté. */
export function RequireAuth({ children, title }: { children: ReactNode; title?: string }) {
  const session = useAuthStore((s) => s.session);
  const needsSetup = useNeedsSetup();
  const { data: health } = useHealth();
  useIdleLock();
  useRealtime(Boolean(session));
  // E7 — poste pas encore installé : choix principal / secondaire d'abord
  if (needsSetup) return <Navigate to="/setup" replace />;
  // E12 — poste principal neuf : assistant de premier démarrage
  if (health?.needsWizard) return <Navigate to="/setup/wizard" replace />;
  return session ? <>{children}</> : <LoginScreen title={title} />;
}
