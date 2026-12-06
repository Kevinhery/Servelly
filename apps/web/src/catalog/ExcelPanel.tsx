import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { useAuthStore } from '../auth/store';
import { CATALOG_KEY } from './api';
import { primaryBtn, secondaryBtn, useErrorText } from './ui';

interface ImportResult {
  applied: boolean;
  summary: Record<string, number> | null;
  issues: { sheet: string; row: number; column: string; messageKey: string }[];
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('fichier illisible'));
    reader.readAsDataURL(file);
  });
}

/** F7.6 — export / import du catalogue en Excel, avec aperçu avant d'enregistrer. */
export function ExcelPanel() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const client = useQueryClient();
  const [file, setFile] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = async () => {
    setError(null);
    // Téléchargement direct depuis le serveur local (même origine)
    const token = useAuthStore.getState().session?.token;
    const res = await fetch('/api/catalog/export', {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }).catch(() => null);
    if (!res?.ok) return setError(t('errors.internal'));
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = 'catalogue-restokasa.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  };

  const run = async (data: string, dryRun: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await withApproval((approvalToken) =>
        api<ImportResult>('/api/catalog/import', {
          method: 'POST',
          body: { file: data, dryRun },
          ...(approvalToken ? { approvalToken } : {}),
        }),
      );
      if (res) setResult(res);
      if (res?.applied) {
        setFile(null);
        void client.invalidateQueries({ queryKey: CATALOG_KEY });
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const summaryKeys = [
    'productsCreated',
    'productsUpdated',
    'productsUnchanged',
    'variantsCreated',
    'variantsUpdated',
    'familiesCreated',
  ];

  return (
    <section
      className="flex flex-col gap-4 rounded-2xl bg-white p-4 shadow-sm dark:bg-stone-800"
      data-testid="excel-panel"
    >
      <h3 className="text-xl font-semibold">{t('import.title')}</h3>
      <p className="text-base opacity-80">{t('import.help')}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={secondaryBtn}
          onClick={download}
          data-testid="excel-export"
        >
          {t('import.export')}
        </button>
        <label className={`${primaryBtn} flex cursor-pointer items-center`}>
          {t('import.choose')}
          <input
            type="file"
            accept=".xlsx"
            className="sr-only"
            data-testid="excel-file"
            onChange={async (e) => {
              const chosen = e.target.files?.[0];
              e.target.value = '';
              if (!chosen) return;
              const data = await toBase64(chosen);
              setFile(data);
              setResult(null);
              await run(data, true);
            }}
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="text-lg text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      {result && (
        <div className="flex flex-col gap-2" data-testid="import-result">
          {result.issues.length > 0 ? (
            <>
              <p className="text-lg font-semibold text-red-700 dark:text-red-400">
                {t('import.hasIssues')}
              </p>
              <ul className="list-disc pl-6 text-base">
                {result.issues.map((i, n) => (
                  <li key={n}>
                    {t('import.issueLine', { sheet: i.sheet, row: i.row, column: i.column })}{' '}
                    {t(i.messageKey)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p className="text-lg font-semibold">
                {result.applied ? t('import.applied') : t('import.preview')}
              </p>
              <ul className="text-base">
                {summaryKeys.map((k) => (
                  <li key={k}>{t(`import.summary.${k}`, { count: result.summary?.[k] ?? 0 })}</li>
                ))}
              </ul>
              {!result.applied && file && (
                <button
                  type="button"
                  className={primaryBtn}
                  disabled={busy}
                  onClick={() => run(file, false)}
                  data-testid="excel-confirm"
                >
                  {t('import.confirm')}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
