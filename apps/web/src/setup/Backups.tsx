/**
 * E12 — Paramètres : sauvegardes (F14.4), clé USB, restauration guidée
 * (F14.5) et mise à jour par clé USB (F14.6). Les actions sur les fichiers ne
 * se font que sur le poste principal lui-même ; le serveur le vérifie.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  backupDrivesSchema,
  backupInfoSchema,
  backupListSchema,
  updateCheckResultSchema,
  updateResultSchema,
  updateStatusSchema,
  type UpdateCheckResult,
  type BackupInfoView,
  type BackupItem,
} from '@restokasa/shared';
import { api } from '../api';
import { useCan } from '../auth/store';
import { Field, cardCls, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { useProfileBase } from '../components/Sidebar';
import { RecoveryCodeCard } from './RecoveryCode';

const LIST_KEY = ['backups'] as const;

function useDate() {
  const { i18n } = useTranslation();
  return (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Source choisie : sauvegarde du poste (sans lecteur) ou d'une clé USB */
interface Source {
  name: string;
  drive?: string;
  createdAt?: string;
}

export function BackupSettings() {
  const { t } = useTranslation();
  const can = useCan();
  const errorText = useErrorText();
  const date = useDate();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: LIST_KEY,
    queryFn: async () => backupListSchema.parse(await api('/api/backups')),
    enabled: can('backup.manage'),
  });
  const [message, setMessage] = useState<string | null>(null);
  const [drive, setDrive] = useState('');
  const [restoring, setRestoring] = useState(false);
  const drives = useQuery({
    queryKey: ['backups', 'drives'],
    queryFn: async () => backupDrivesSchema.parse(await api('/api/backups/drives')),
    enabled: Boolean(data?.canRestore),
    refetchInterval: 10_000,
  });
  const now = useMutation({
    mutationFn: () => api('/api/backups', { method: 'POST', body: {} }),
    onSuccess: async () => {
      setMessage(t('backup.done'));
      await qc.invalidateQueries({ queryKey: LIST_KEY });
    },
    onError: (e) => setMessage(errorText(e)),
  });
  const usb = useMutation({
    mutationFn: (d: string) =>
      api<{ path: string }>('/api/backups/usb', { method: 'POST', body: { drive: d } }),
    onSuccess: async (r) => {
      setMessage(t('backup.usbDone', { path: r.path }));
      await qc.invalidateQueries({ queryKey: ['backups', 'drives'] });
    },
    onError: (e) => setMessage(errorText(e)),
  });

  if (!can('backup.manage') || !data) return null;
  const driveList = drives.data ?? [];
  const chosenDrive = drive || driveList[0]?.path || '';

  return (
    <>
      <RecoveryCodeCard />
      <section className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="settings-backups">
        <h3 className="text-base font-bold">{t('backup.title')}</h3>
        {!data.enabled ? (
          <p className="text-sm text-muted">{t('backup.disabled')}</p>
        ) : (
          <>
            <p className="text-sm" data-testid="backup-last">
              {data.lastAt ? t('backup.last', { date: date(data.lastAt) }) : t('backup.none')}
            </p>
            <p className="text-sm text-muted">{t('backup.auto')}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={primaryBtn}
                onClick={() => now.mutate()}
                disabled={now.isPending}
                data-testid="backup-now"
              >
                {t('backup.now')}
              </button>
            </div>
            {data.canRestore && (
              <div className="flex flex-wrap items-end gap-2">
                {driveList.length === 0 ? (
                  <p className="text-sm text-muted">{t('backup.noUsb')}</p>
                ) : (
                  <>
                    <Field label={t('backup.usbDrive')}>
                      <select
                        className={inputCls}
                        value={chosenDrive}
                        onChange={(e) => setDrive(e.target.value)}
                      >
                        {driveList.map((d) => (
                          <option key={d.path} value={d.path}>
                            {d.path}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <button
                      type="button"
                      className={secondaryBtn}
                      onClick={() => usb.mutate(chosenDrive)}
                      disabled={usb.isPending}
                      data-testid="backup-usb"
                    >
                      {t('backup.usb')}
                    </button>
                  </>
                )}
              </div>
            )}
            {message && (
              <p className="text-sm" role="status" data-testid="backup-message">
                {message}
              </p>
            )}
            {data.items.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">
                  {t('backup.list', { count: data.items.length })}
                </summary>
                <ul className="mt-2 flex flex-col gap-1">
                  {data.items.map((i) => (
                    <li key={i.name} className="flex justify-between gap-2">
                      <span>{date(i.createdAt)}</span>
                      <span className="text-muted">{t(`backup.reasons.${i.reason}`)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {data.canRestore &&
              (restoring ? (
                <RestorePanel
                  local={data.items}
                  usb={driveList.flatMap((d) => d.files.map((f) => ({ ...f, drive: d.path })))}
                  onCancel={() => setRestoring(false)}
                />
              ) : (
                <div>
                  <button
                    type="button"
                    className={secondaryBtn}
                    onClick={() => setRestoring(true)}
                    data-testid="backup-restore-open"
                  >
                    {t('backup.restore')}
                  </button>
                </div>
              ))}
          </>
        )}
      </section>
      <UpdateSettings />
    </>
  );
}

/**
 * Restauration guidée (règle 5). `setup` : nouveau PC pas encore installé,
 * sauvegarde d'une clé USB et code de secours obligatoires, sans PIN.
 */
export function RestorePanel(props: {
  setup?: boolean;
  local?: BackupItem[];
  usb?: Array<BackupItem & { drive: string }>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const date = useDate();
  const setupDrives = useQuery({
    queryKey: ['setup', 'backups'],
    queryFn: async () => backupDrivesSchema.parse(await api('/api/setup/backups')),
    enabled: Boolean(props.setup),
    refetchInterval: 5_000,
  });
  const usbFiles = props.setup
    ? (setupDrives.data ?? []).flatMap((d) => d.files.map((f) => ({ ...f, drive: d.path })))
    : (props.usb ?? []);
  const sources: Source[] = [...(props.local ?? []), ...usbFiles];
  const [chosen, setChosen] = useState<Source | null>(null);
  const [otherPc, setOtherPc] = useState(Boolean(props.setup));
  const [code, setCode] = useState('');
  const [info, setInfo] = useState<BackupInfoView | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const prefix = props.setup ? '/api/setup/backups' : '/api/backups';

  const body = (s: Source) => ({
    name: s.name,
    ...(s.drive ? { drive: s.drive } : {}),
    ...(otherPc && code.trim() ? { recoveryCode: code.trim() } : {}),
  });

  const inspect = async (s: Source) => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      setInfo(
        backupInfoSchema.parse(await api(`${prefix}/inspect`, { method: 'POST', body: body(s) })),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      await api(`${prefix}/restore`, {
        method: 'POST',
        body: { ...body(chosen), ...(props.setup ? {} : { pin }) },
      });
      setDone(true);
      window.setTimeout(() => window.location.assign('/pos'), 8000);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <p className={`${cardCls} p-4`} role="status" data-testid="restore-done">
        {t('backup.restarting')}
      </p>
    );
  }

  return (
    <div className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="restore-panel">
      <h4 className="font-bold">{t(props.setup ? 'backup.restoreNewPc' : 'backup.restore')}</h4>
      <p className="text-sm text-muted">
        {t(props.setup ? 'backup.restoreNewPcHint' : 'backup.restoreHint')}
      </p>
      {sources.length === 0 ? (
        <p className="text-sm">{t('backup.noFile')}</p>
      ) : (
        <Field label={t('backup.choose')}>
          <select
            className={inputCls}
            value={chosen ? `${chosen.drive ?? ''}|${chosen.name}` : ''}
            onChange={(e) => {
              const [d, n] = e.target.value.split('|');
              setChosen(sources.find((s) => (s.drive ?? '') === d && s.name === n) ?? null);
              setInfo(null);
            }}
            data-testid="restore-source"
          >
            <option value="">—</option>
            {sources.map((s) => (
              <option key={`${s.drive ?? ''}|${s.name}`} value={`${s.drive ?? ''}|${s.name}`}>
                {s.createdAt ? date(s.createdAt) : s.name}
                {s.drive ? ` · ${t('backup.onUsb', { drive: s.drive })}` : ''}
              </option>
            ))}
          </select>
        </Field>
      )}
      {!props.setup && (
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={otherPc}
            onChange={(e) => setOtherPc(e.target.checked)}
          />
          {t('backup.fromOtherPc')}
        </label>
      )}
      {otherPc && (
        <Field label={t('recovery.title')}>
          <input
            className={`${inputCls} font-mono uppercase tracking-widest`}
            value={code}
            autoComplete="off"
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
            onChange={(e) => setCode(e.target.value)}
            data-testid="restore-code"
          />
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={secondaryBtn}
          disabled={!chosen || busy || (otherPc && !code.trim())}
          onClick={() => chosen && void inspect(chosen)}
          data-testid="restore-inspect"
        >
          {t('backup.inspect')}
        </button>
        <button type="button" className={secondaryBtn} onClick={props.onCancel}>
          {t('catalog.close')}
        </button>
      </div>
      {info && (
        <div
          className="flex flex-col gap-2 rounded-xl bg-sunken p-3 text-sm"
          data-testid="restore-info"
        >
          <p>{t('backup.infoEstablishment', { name: info.establishment ?? '—' })}</p>
          <p>
            {info.lastZ
              ? t('backup.infoLastZ', { number: info.lastZ.number, date: date(info.lastZ.at) })
              : t('backup.infoNoZ')}
          </p>
          {chosen?.createdAt && <p>{t('backup.infoDate', { date: date(chosen.createdAt) })}</p>}
          <p className="font-medium">{t('backup.warning')}</p>
          {!props.setup && (
            <Field label={t('backup.pin')}>
              <input
                className={`${inputCls} tracking-[0.4em]`}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                data-testid="restore-pin"
              />
            </Field>
          )}
          <div>
            <button
              type="button"
              className={`${primaryBtn} min-h-12`}
              disabled={busy || (!props.setup && pin.length !== 4)}
              onClick={() => void restore()}
              data-testid="restore-confirm"
            >
              {t('backup.restoreNow')}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}

/** Paquets téléchargés par Internet (et non trouvés sur une clé USB) */
const INTERNET_DRIVE = 'internet';

function useUpdateStatus(enabled = true) {
  return useQuery({
    queryKey: ['update'],
    queryFn: async () => updateStatusSchema.parse(await api('/api/update')),
    refetchInterval: 10_000,
    enabled,
  });
}

/**
 * Mises à jour par Internet — bandeau du gérant : une nouvelle version a été
 * téléchargée et attend qu'il choisisse le moment de l'installer.
 */
export function UpdateBanner() {
  const { t } = useTranslation();
  const can = useCan();
  const base = useProfileBase();
  const { data } = useUpdateStatus(can('settings.manage'));
  const online = data?.enabled ? data.packages.find((p) => p.drive === INTERNET_DRIVE) : undefined;
  if (!online) return null;
  return (
    <div
      role="status"
      data-testid="update-banner"
      className="flex w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-accent-soft px-4 py-1.5 text-sm text-ink"
    >
      <span>{t('update.banner', { version: online.version })}</span>
      <Link to={`${base}/settings#update`} className="font-semibold underline">
        {t('update.bannerLink')}
      </Link>
    </div>
  );
}

/** F14.6 — mise à jour par Internet ou clé USB, et retour à la version précédente (7 jours) */
function UpdateSettings() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const { data } = useUpdateStatus();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<UpdateCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const enabled = data?.enabled === true;
  // Arrivée depuis le bandeau : la section se montre
  useEffect(() => {
    if (enabled && window.location.hash === '#update') ref.current?.scrollIntoView();
  }, [enabled]);
  if (!data?.enabled) return null;

  const check = async () => {
    setChecking(true);
    setChecked(null);
    setMessage(null);
    try {
      setChecked(
        updateCheckResultSchema.parse(await api('/api/update/check', { method: 'POST', body: {} })),
      );
      await qc.invalidateQueries({ queryKey: ['update'] });
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setChecking(false);
    }
  };

  const run = async (path: string, body: object) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = updateResultSchema.partial().parse(await api(path, { method: 'POST', body }));
      setMessage(
        r.ok === false
          ? t('update.failed', { version: r.version })
          : t('update.restarting', { version: r.version }),
      );
      window.setTimeout(() => window.location.assign('/pos'), 10_000);
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      ref={ref}
      id="update"
      className={`${cardCls} flex scroll-mt-4 flex-col gap-3 p-4`}
      data-testid="settings-update"
    >
      <h3 className="text-base font-bold">{t('update.title')}</h3>
      <p className="text-sm">{t('update.current', { version: data.version })}</p>
      {data.status === 'rolled_back' && (
        <p className="text-sm text-danger-ink">{t('update.lastRolledBack')}</p>
      )}
      {data.packages.length === 0 ? (
        <p className="text-sm text-muted">{t('update.none')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.packages.map((p) => (
            <li key={`${p.drive}${p.name}`} className="flex flex-wrap items-center gap-2">
              <span className="text-sm">
                {p.drive === INTERNET_DRIVE
                  ? t('update.foundOnline', { version: p.version })
                  : t('update.found', { version: p.version, drive: p.drive })}
              </span>
              <button
                type="button"
                className={primaryBtn}
                disabled={busy}
                onClick={() => void run('/api/update/install', { drive: p.drive, name: p.name })}
              >
                {t('update.install')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted">{t('update.safe')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={secondaryBtn}
          disabled={checking || busy}
          onClick={() => void check()}
          data-testid="update-check"
        >
          {checking ? t('update.checking') : t('update.check')}
        </button>
        {checked && (
          <span className="text-sm" role="status" data-testid="update-check-result">
            {checked.status === 'ready'
              ? t('update.checkReady', { version: checked.version })
              : t(`update.checkResult.${checked.status}`)}
          </span>
        )}
      </div>
      {data.canRollback && data.previous && (
        <div>
          <button
            type="button"
            className={secondaryBtn}
            disabled={busy}
            onClick={() => void run('/api/update/rollback', {})}
          >
            {t('update.rollback', { version: data.previous })}
          </button>
        </div>
      )}
      {message && (
        <p className="text-sm" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
