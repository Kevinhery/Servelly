/**
 * E13 — Paramètres : appareil fiscal (DEF) et factures en attente de
 * normalisation (F15.2, F15.3). Seul le poste principal parle au DEF.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fiscalStatusSchema, type FiscalDeviceSetting } from '@restokasa/shared';
import { api } from '../api';
import { useCan } from '../auth/store';
import { Field, cardCls, inputCls, secondaryBtn, useErrorText } from '../catalog/ui';

const KEY = ['fiscal', 'status'] as const;

export function FiscalSettings() {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: async () => fiscalStatusSchema.parse(await api('/api/fiscal/status')),
    enabled: can('settings.manage'),
    refetchInterval: 15_000,
  });
  const setDevice = useMutation({
    mutationFn: async (device: FiscalDeviceSetting) =>
      fiscalStatusSchema.parse(
        await api('/api/fiscal/device', { method: 'PUT', body: { device } }),
      ),
    onSuccess: (s) => {
      qc.setQueryData(KEY, s);
      setMessage(null);
    },
    onError: (e) => setMessage(errorText(e)),
  });
  const retry = useMutation({
    mutationFn: async () =>
      fiscalStatusSchema.parse(await api('/api/fiscal/retry', { method: 'POST', body: {} })),
    onSuccess: (s) => qc.setQueryData(KEY, s),
    onError: (e) => setMessage(errorText(e)),
  });

  if (!can('settings.manage') || !data) return null;
  const date = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' });

  return (
    <section className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="settings-fiscal">
      <h3 className="text-base font-bold">{t('fiscalDevice.title')}</h3>
      <p className="text-sm text-muted">{t('fiscalDevice.explain')}</p>
      {!data.hasTaxId && (
        <p
          className="text-sm font-semibold text-warning-ink"
          role="alert"
          data-testid="fiscal-no-nif"
        >
          {t('fiscalDevice.noTaxId')}
        </p>
      )}
      <Field label={t('fiscalDevice.device')}>
        <select
          className={inputCls}
          value={data.device}
          onChange={(e) => setDevice.mutate(e.target.value as FiscalDeviceSetting)}
          disabled={setDevice.isPending}
          data-testid="fiscal-device"
        >
          <option value="none">{t('fiscalDevice.none')}</option>
          <option value="simulation">{t('fiscalDevice.simulation')}</option>
        </select>
      </Field>
      {data.device === 'simulation' && (
        <p className="text-sm font-semibold text-warning-ink">
          {t('fiscalDevice.simulationWarning')}
        </p>
      )}
      {!data.principal && <p className="text-sm text-muted">{t('fiscalDevice.principalOnly')}</p>}
      <p className="text-sm" data-testid="fiscal-pending">
        {data.pending === 0
          ? t('fiscalDevice.allDone')
          : t('fiscalDevice.pending', { count: data.pending })}
      </p>
      {data.pending > 0 && data.lastError && data.lastAttemptAt && (
        <p className="text-sm text-muted">
          {t('fiscalDevice.lastError', { date: date(data.lastAttemptAt) })}
        </p>
      )}
      {data.pending > 0 && data.device !== 'none' && data.principal && (
        <div>
          <button
            type="button"
            className={secondaryBtn}
            onClick={() => retry.mutate()}
            disabled={retry.isPending}
            data-testid="fiscal-retry"
          >
            {t('fiscalDevice.retry')}
          </button>
        </div>
      )}
      {message && (
        <p className="text-sm text-danger-ink" role="alert">
          {message}
        </p>
      )}
    </section>
  );
}
