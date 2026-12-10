/**
 * E7 (règle 1) — premier démarrage : « Poste principal » ou « Poste
 * secondaire ». Le secondaire cherche le principal sur le réseau local, puis
 * se relie avec le code créé sur le principal (Paramètres > Appareils >
 * Caisse secondaire). Le poste redémarre ensuite dans son rôle.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router';
import { api, useHealth } from '../api';
import { cardCls, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { Layout } from '../components/Layout';
import { Vault, Wine } from '../components/icons';
import { RestorePanel } from '../setup/Backups';

interface Found {
  url: string;
  name: string;
  stationId: string;
}

export function SetupPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { data: health } = useHealth();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'choose' | 'secondary' | 'restore' | 'done'>('choose');
  const [restart, setRestart] = useState(false);
  const [found, setFound] = useState<Found[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async () => {
    setSearching(true);
    setFound(null);
    try {
      const list = await api<Found[]>('/api/setup/discover');
      setFound(list);
      if (list[0]) setAddress(list[0].url.replace(/^http:\/\//, ''));
    } catch {
      setFound([]);
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (mode === 'secondary') void search();
  }, [mode]);

  // Déjà installé : retour à la caisse (ou à l'assistant si l'établissement manque)
  if (health?.role && mode !== 'done') {
    return <Navigate to={health.needsWizard ? '/setup/wizard' : '/pos'} replace />;
  }

  const finish = (res: { restart: boolean }) => {
    setRestart(res.restart);
    setMode('done');
    if (res.restart) window.setTimeout(() => window.location.assign('/pos'), 6000);
    // Sans redémarrage (développement) : l'assistant de premier démarrage suit
    else void qc.invalidateQueries({ queryKey: ['health'] });
  };

  const choosePrincipal = async () => {
    setBusy(true);
    setError(null);
    try {
      finish(await api<{ restart: boolean }>('/api/setup/principal', { method: 'POST', body: {} }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const join = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      finish(
        await api<{ restart: boolean }>('/api/setup/join', {
          method: 'POST',
          body: { principalUrl: address, code },
        }),
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layout title={t('setup.title')}>
      <div className="flex w-full max-w-2xl flex-col gap-4 text-left" data-testid="setup-page">
        <h2 className="text-2xl font-extrabold">{t('setup.title')}</h2>
        {mode === 'done' ? (
          <p className={`${cardCls} p-4`} role="status" data-testid="setup-done">
            {t(restart ? 'setup.restarting' : 'setup.done')}
          </p>
        ) : mode === 'choose' ? (
          <>
            <p className="text-sm text-muted">{t('setup.hint')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                className={`${cardCls} flex flex-col items-start gap-2 p-4 text-left hover:border-primary`}
                onClick={() => void choosePrincipal()}
                disabled={busy}
                data-testid="setup-principal"
              >
                <Vault className="h-6 w-6 text-primary-ink" aria-hidden />
                <span className="text-lg font-bold">{t('setup.principal')}</span>
                <span className="text-sm text-muted">{t('setup.principalHint')}</span>
              </button>
              <button
                type="button"
                className={`${cardCls} flex flex-col items-start gap-2 p-4 text-left hover:border-primary`}
                onClick={() => setMode('secondary')}
                disabled={busy}
                data-testid="setup-secondary"
              >
                <Wine className="h-6 w-6 text-primary-ink" aria-hidden />
                <span className="text-lg font-bold">{t('setup.secondary')}</span>
                <span className="text-sm text-muted">{t('setup.secondaryHint')}</span>
              </button>
            </div>
            {/* E12 — nouveau PC : reprendre la sauvegarde d'une clé USB avec le code de secours */}
            <button
              type="button"
              className={`${secondaryBtn} self-start`}
              onClick={() => setMode('restore')}
              disabled={busy}
              data-testid="setup-restore"
            >
              {t('backup.restoreNewPc')}
            </button>
          </>
        ) : mode === 'restore' ? (
          <RestorePanel setup onCancel={() => setMode('choose')} />
        ) : (
          <form onSubmit={join} className={`${cardCls} flex flex-col gap-3 p-4`}>
            <p className="text-sm" role="status">
              {searching
                ? t('setup.searching')
                : found && found.length > 0
                  ? `${t('setup.found')} : ${found.map((f) => `${f.name} (${f.url})`).join(', ')}`
                  : t('setup.notFound')}
            </p>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t('setup.address')}
              <input
                className={inputCls}
                value={address}
                required
                placeholder="192.168.1.10:4310"
                onChange={(e) => setAddress(e.target.value)}
                data-testid="setup-address"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t('setup.code')}
              <input
                className={`${inputCls} tracking-[0.3em] uppercase`}
                value={code}
                required
                autoComplete="off"
                onChange={(e) => setCode(e.target.value)}
                data-testid="setup-code"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={`${primaryBtn} min-h-12`} disabled={busy}>
                {t('setup.join')}
              </button>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => void search()}
                disabled={searching}
              >
                {t('setup.search')}
              </button>
              <button type="button" className={secondaryBtn} onClick={() => setMode('choose')}>
                {t('catalog.close')}
              </button>
            </div>
          </form>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger-ink">
            {error}
          </p>
        )}
      </div>
    </Layout>
  );
}

/** Redirige vers l'installation tant que le poste n'a pas de rôle */
export function useNeedsSetup(): boolean {
  const { data } = useHealth();
  return data?.role === null;
}
