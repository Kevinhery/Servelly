/**
 * E16 — envoi des clôtures en ligne (F18.1 → F18.8) côté écran :
 * état de l'envoi et « Réessayer » sur la page Caisse, bandeau permanent tant
 * qu'une clôture attend, rappel au gérant, ouverture de secours avec motif.
 * Rien n'est calculé ici : l'état vient du poste principal.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { uploadStatusSchema, type UploadItem, type UploadStatus } from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { useAuthStore, useCan } from '../auth/store';
import { Field, Modal, cardCls, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { ShieldCheck } from '../components/icons';
import { useProfileBase } from '../components/Sidebar';

export const UPLOAD_KEY = ['uploads'] as const;
const REMINDER_STORAGE = 'servelly.uploadReminderAt';

export function useUploadStatus() {
  const logged = useAuthStore((s) => Boolean(s.session));
  return useQuery({
    queryKey: UPLOAD_KEY,
    queryFn: async () => uploadStatusSchema.parse(await api('/api/uploads/status')),
    enabled: logged,
    refetchInterval: 60_000,
    retry: false,
  });
}

/** Une clôture attend son accusé (poste activé uniquement : règle 6) */
export function hasPending(s: UploadStatus | undefined): s is UploadStatus {
  return Boolean(s && s.mode === 'activated' && s.pending.length > 0);
}

function useDate() {
  const { i18n } = useTranslation();
  return (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString(i18n.language, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
}

function useSetStatus() {
  const qc = useQueryClient();
  return (s: UploadStatus) => {
    qc.setQueryData(UPLOAD_KEY, s);
    void qc.invalidateQueries({ queryKey: ['cash'] });
  };
}

export function useRetryUpload() {
  const set = useSetStatus();
  return useMutation({
    mutationFn: async () =>
      uploadStatusSchema.parse(await api('/api/uploads/retry', { method: 'POST', body: {} })),
    onSuccess: set,
  });
}

/** Règle 7 — ouverture de secours : droit du gérant, sinon validation par son PIN */
function useEmergencyOpen() {
  const set = useSetStatus();
  return useMutation({
    mutationFn: async (reason: string) => {
      const res = await withApproval((approvalToken) =>
        api('/api/uploads/emergency-open', {
          method: 'POST',
          body: { reason },
          ...(approvalToken ? { approvalToken } : {}),
        }),
      );
      return res ? uploadStatusSchema.parse(res) : null;
    },
    onSuccess: (s) => {
      if (s) set(s);
    },
  });
}

function useReminderSetting() {
  const set = useSetStatus();
  return useMutation({
    mutationFn: async (reminderHours: number) =>
      uploadStatusSchema.parse(
        await api('/api/uploads/settings', { method: 'POST', body: { reminderHours } }),
      ),
    onSuccess: set,
  });
}

/** Fenêtre « Ouvrir la journée sans Internet » ; `onOpened` relance l'ouverture de caisse */
export function EmergencyDialog({ onClose, onOpened }: { onClose: () => void; onOpened?: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const emergency = useEmergencyOpen();
  const [reason, setReason] = useState('');
  const valid = reason.trim().length >= 3;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const res = await emergency.mutateAsync(reason.trim()).catch(() => undefined);
    if (res) {
      onClose();
      onOpened?.();
    }
  };
  return (
    <Modal title={t('upload.emergencyTitle')} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <p className="text-sm text-muted">{t('upload.emergencyHint')}</p>
        <Field label={t('upload.reason')}>
          <input
            className={inputCls}
            value={reason}
            placeholder={t('upload.reasonPlaceholder')}
            onChange={(e) => setReason(e.target.value)}
            data-testid="emergency-reason"
          />
        </Field>
        <button
          type="submit"
          className={`${primaryBtn} min-h-12`}
          disabled={!valid || emergency.isPending}
          data-testid="emergency-confirm"
        >
          {t('upload.emergencyConfirm')}
        </button>
        {emergency.isError && (
          <p role="alert" className="text-sm text-danger-ink">
            {errorText(emergency.error)}
          </p>
        )}
      </form>
    </Modal>
  );
}

/**
 * Actions quand l'ouverture est bloquée : « Réessayer » et, si permis,
 * « Ouverture de secours ». Utilisé sous le formulaire d'ouverture de caisse.
 */
export function DayBlockedActions({ onUnblocked }: { onUnblocked: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { data } = useUploadStatus();
  const retry = useRetryUpload();
  const [emergency, setEmergency] = useState(false);
  return (
    <div className="flex flex-col gap-2" data-testid="day-blocked">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={secondaryBtn}
          disabled={retry.isPending}
          onClick={async () => {
            const s = await retry.mutateAsync().catch(() => undefined);
            if (s?.canOpenDay) onUnblocked();
          }}
          data-testid="upload-retry-open"
        >
          {t('upload.retry')}
        </button>
        {data?.emergencyAllowed && (
          <button
            type="button"
            className={secondaryBtn}
            onClick={() => setEmergency(true)}
            data-testid="emergency-open"
          >
            <ShieldCheck size={16} aria-hidden="true" />
            {t('upload.emergencyOpen')}
          </button>
        )}
      </div>
      {retry.isError && (
        <p role="alert" className="text-sm text-danger-ink">
          {errorText(retry.error)}
        </p>
      )}
      {emergency && <EmergencyDialog onClose={() => setEmergency(false)} onOpened={onUnblocked} />}
    </div>
  );
}

function PendingLine({ item }: { item: UploadItem }) {
  const { t, i18n } = useTranslation();
  const date = useDate();
  return (
    <li className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger-ink" data-testid={`upload-pending-${item.zNumber}`}>
      {t('upload.pendingItem', { number: item.zNumber, date: date(item.businessDate) })}
      {item.lastAttemptAt && (
        <span className="text-muted">
          {' · '}
          {t('upload.lastAttempt', {
            time: new Date(item.lastAttemptAt).toLocaleTimeString(i18n.language, {
              hour: '2-digit',
              minute: '2-digit',
            }),
          })}
        </span>
      )}
    </li>
  );
}

/** Règle 8 — carte de la page Caisse : état de l'envoi, Réessayer, réglage du rappel */
export function UploadCard() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const date = useDate();
  const can = useCan();
  const { data } = useUploadStatus();
  const retry = useRetryUpload();
  const reminder = useReminderSetting();
  if (!data || data.mode === 'secondary') return null;
  const pending = hasPending(data);
  return (
    <div className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="upload-card" data-state={data.state}>
      <h4 className="text-base font-bold">{t('upload.title')}</h4>
      {data.mode === 'demo' ? (
        <p className="text-sm text-muted">{t('upload.demo')}</p>
      ) : (
        <>
          {pending ? (
            <ul className="flex flex-col gap-2">
              {data.pending.map((p) => (
                <PendingLine key={p.zNumber} item={p} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-success-ink" data-testid="upload-all-sent">
              {t('upload.allSent')}
            </p>
          )}
          <p className="text-sm text-muted">
            {data.lastAck
              ? t('upload.lastAck', { number: data.lastAck.zNumber, date: date(data.lastAck.businessDate) })
              : t('upload.none')}
          </p>
          {data.state === 'sending' && <p className="text-sm">{t('upload.sending')}</p>}
          {data.state === 'waiting' && pending && <p className="text-sm">{t('upload.waiting')}</p>}
          {data.emergencyDay && <p className="text-sm text-danger-ink">{t('upload.emergencyDay')}</p>}
          {pending && !data.canOpenDay && <p className="text-sm">{t('upload.blocked')}</p>}
          <div className="flex flex-wrap items-center gap-3">
            {pending && (
              <button
                type="button"
                className={primaryBtn}
                disabled={retry.isPending}
                onClick={() => retry.mutate()}
                data-testid="upload-retry"
              >
                {t('upload.retry')}
              </button>
            )}
            {can('settings.manage') && (
              <label className="flex items-center gap-2 text-sm">
                {t('upload.reminderLabel')}
                <select
                  className={`${inputCls} w-auto`}
                  value={data.reminderHours}
                  onChange={(e) => reminder.mutate(Number(e.target.value))}
                  data-testid="upload-reminder-hours"
                >
                  {[1, 2, 3, 4, 6, 8, 12].map((h) => (
                    <option key={h} value={h}>
                      {t('upload.reminderHours', { count: h })}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {(retry.isError || reminder.isError) && (
            <p role="alert" className="text-sm text-danger-ink">
              {errorText(retry.error ?? reminder.error)}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Règle 9 — bandeau permanent tant qu'une clôture attend son envoi */
export function UploadBanner() {
  const { t } = useTranslation();
  const date = useDate();
  const can = useCan();
  const base = useProfileBase();
  const { data } = useUploadStatus();
  if (!hasPending(data)) return null;
  const first = data.pending[0];
  return (
    <div
      role="status"
      data-testid="upload-banner"
      className="flex w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-danger-soft px-4 py-1.5 text-sm text-danger-ink"
    >
      <span>
        {t('upload.banner', { count: data.pending.length, date: first ? date(first.businessDate) : '' })}
      </span>
      {can('payment.take') && (
        <Link to={`${base}/cash`} className="font-semibold underline">
          {t('upload.bannerLink')}
        </Link>
      )}
    </div>
  );
}

/**
 * Règle 9 — rappel au gérant : à l'ouverture de l'application, puis toutes
 * les `reminderHours` heures (réglable), sur la caisse comme sur le téléphone.
 */
export function UploadReminder() {
  const { t } = useTranslation();
  const date = useDate();
  const can = useCan();
  const { data } = useUploadStatus();
  const [open, setOpen] = useState(false);
  const manager = can('day.emergency_open');
  const pending = hasPending(data);
  const hours = data?.reminderHours ?? 2;

  useEffect(() => {
    if (!manager || !pending) return;
    const check = () => {
      const last = Number(window.localStorage.getItem(REMINDER_STORAGE) ?? 0);
      if (Date.now() - last >= hours * 3_600_000) setOpen(true);
    };
    check();
    const id = window.setInterval(check, 60_000);
    return () => window.clearInterval(id);
  }, [manager, pending, hours]);

  if (!open || !hasPending(data)) return null;
  const close = () => {
    window.localStorage.setItem(REMINDER_STORAGE, String(Date.now()));
    setOpen(false);
  };
  const first = data.pending[0];
  return (
    <Modal title={t('upload.reminderTitle')} onClose={close}>
      <div className="flex flex-col gap-3" data-testid="upload-reminder">
        <p className="text-sm">{t('upload.reminderText', { date: first ? date(first.businessDate) : '' })}</p>
        <button type="button" className={`${primaryBtn} min-h-12`} onClick={close}>
          {t('upload.reminderOk')}
        </button>
      </div>
    </Modal>
  );
}
