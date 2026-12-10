/**
 * E11 (règle 8, F5.2) — feuille des QR codes des tables pour le gérant :
 * chaque QR ouvre le menu de la table sur le Wi-Fi de l'établissement.
 * « Changer le QR » rend l'ancien inutilisable (QR volé ou recopié).
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { tableQrSchema, type TableQr } from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { Modal, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { PrintSheet } from '../components/PrintSheet';
import { QrSvg } from '../devices/DevicesSettings';

const QR_KEY = ['floor', 'qr'] as const;

export function QrSheetDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const client = useQueryClient();
  const { data: tables = [] } = useQuery({
    queryKey: QR_KEY,
    queryFn: async () => tableQrSchema.array().parse(await api('/api/floor/qr')),
  });
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const renew = useMutation({
    mutationFn: (id: string) =>
      withApproval((approvalToken) =>
        api(`/api/floor/tables/${id}/qr`, {
          method: 'POST',
          body: {},
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: QR_KEY }),
    onError: (err) => setError(errorText(err)),
  });
  return (
    <Modal title={t('qrSheet.title')} onClose={onClose}>
      <div className="flex flex-col gap-3" data-testid="qr-sheet">
        <p className="text-sm text-muted">{t('qrSheet.hint')}</p>
        <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto">
          {tables.map((tb) => (
            <li key={tb.id} className="flex items-center gap-3 rounded-xl border border-line p-2">
              <QrSvg text={tb.url} size={72} />
              <div className="flex flex-1 flex-col">
                <strong>{t('order.tableTitle', { name: tb.name })}</strong>
                <a
                  href={tb.url}
                  target="_blank"
                  rel="noreferrer"
                  className="break-all text-xs text-muted underline"
                  data-testid={`qr-url-${tb.name}`}
                >
                  {tb.url}
                </a>
              </div>
              <button
                type="button"
                className={secondaryBtn}
                data-testid={`qr-renew-${tb.name}`}
                disabled={renew.isPending}
                onClick={() => renew.mutate(tb.id)}
              >
                {t('qrSheet.renew')}
              </button>
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className="text-sm text-danger-ink">
            {error}
          </p>
        )}
        <button
          type="button"
          className={primaryBtn}
          disabled={tables.length === 0}
          onClick={() => setPrinting(true)}
        >
          {t('qrSheet.print')}
        </button>
      </div>
      {printing && (
        <PrintSheet onDone={() => setPrinting(false)}>
          <Sheet tables={tables} />
        </PrintSheet>
      )}
    </Modal>
  );
}

function Sheet({ tables }: { tables: TableQr[] }) {
  const { t } = useTranslation();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8mm' }}>
      {tables.map((tb) => (
        <div
          key={tb.id}
          style={{
            border: '1px solid #999',
            borderRadius: '4mm',
            padding: '4mm',
            textAlign: 'center',
            breakInside: 'avoid',
          }}
        >
          <div style={{ fontSize: '16pt', fontWeight: 700 }}>
            {t('order.tableTitle', { name: tb.name })}
          </div>
          <QrSvg text={tb.url} size={150} />
          <div style={{ fontSize: '9pt' }}>{t('qrSheet.scan')}</div>
        </div>
      ))}
    </div>
  );
}
