/**
 * E12 — code de secours (réponse de Nygma) : montré une seule fois au gérant,
 * à noter sur papier. Il sert à relire une sauvegarde sur un autre PC.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { recoveryCodeSchema } from '@restokasa/shared';
import { api } from '../api';
import { useCan } from '../auth/store';
import { cardCls, primaryBtn } from '../catalog/ui';

const KEY = ['recovery-code'] as const;

export function useRecoveryCode(enabled = true) {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => recoveryCodeSchema.parse(await api('/api/backups/recovery-code')),
    enabled,
    retry: false,
  });
}

export function RecoveryCodeCard({ onDone }: { onDone?: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const { data } = useRecoveryCode(can('backup.manage'));
  const [noted, setNoted] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!data?.code) return null;
  const confirm = async () => {
    setBusy(true);
    try {
      await api('/api/backups/recovery-code/ack', { method: 'POST', body: {} });
      await qc.invalidateQueries({ queryKey: KEY });
      onDone?.();
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className={`${cardCls} flex flex-col gap-3 border-accent p-4`}
      data-testid="recovery-code-card"
    >
      <h3 className="text-lg font-bold">{t('recovery.title')}</h3>
      <p className="text-sm">{t('recovery.explain')}</p>
      <p
        className="select-all rounded-xl bg-sunken p-3 text-center font-mono text-2xl font-extrabold tracking-widest"
        data-testid="recovery-code"
      >
        {data.code}
      </p>
      <p className="text-sm text-muted">{t('recovery.keep')}</p>
      <label className="flex min-h-10 items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="h-5 w-5"
          checked={noted}
          onChange={(e) => setNoted(e.target.checked)}
          data-testid="recovery-noted"
        />
        {t('recovery.noted')}
      </label>
      <div>
        <button
          type="button"
          className={`${primaryBtn} min-h-12`}
          disabled={!noted || busy}
          onClick={() => void confirm()}
          data-testid="recovery-confirm"
        >
          {t('recovery.confirm')}
        </button>
      </div>
    </section>
  );
}
