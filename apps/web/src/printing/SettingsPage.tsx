/**
 * Paramètres (E5) : impression. Imprimante de ce poste (tiroir-caisse branché
 * dessus), largeur du papier, en-tête et pied de page du ticket (F14.3),
 * imprimantes des postes de préparation, impressions en attente.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  printJobListSchema,
  printingSettingsSchema,
  type PrepStation,
  type PrintingSettings,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { useCatalog, useCatalogMutation } from '../catalog/api';
import { Field, cardCls, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { Printer, Settings } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { BackupSettings } from '../setup/Backups';
import { FiscalSettings } from '../fiscal/FiscalSettings';
import { PRINT_JOBS_KEY } from './PrintButtons';
import { DevicesSettings } from '../devices/DevicesSettings';
import { StationsSettings } from '../sync/StationsSettings';
import { LicenceSettings } from '../licence/licence';
import { EstablishmentSettings } from '../settings/EstablishmentSettings';

const SETTINGS_KEY = ['settings', 'printing'] as const;

export function usePrintJobs() {
  return useQuery({
    queryKey: PRINT_JOBS_KEY,
    queryFn: async () => printJobListSchema.parse(await api('/api/print/jobs')),
    refetchInterval: 15_000,
  });
}

function Status({ ok, error }: { ok?: string | null; error?: string | null }) {
  if (error)
    return (
      <p role="alert" className="text-sm text-danger-ink">
        {error}
      </p>
    );
  if (ok)
    return (
      <p role="status" className="text-sm text-success-ink">
        {ok}
      </p>
    );
  return null;
}

export function StationPrinting() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: async () => printingSettingsSchema.parse(await api('/api/settings/printing')),
  });
  const [form, setForm] = useState<PrintingSettings | null>(null);
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  const save = useMutation({
    mutationFn: (body: PrintingSettings) =>
      withApproval((approvalToken) =>
        api('/api/settings/printing', {
          method: 'PUT',
          body,
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: SETTINGS_KEY }),
  });
  const test = useMutation({
    mutationFn: (target: string) =>
      withApproval((approvalToken) =>
        api('/api/settings/printing/test', {
          method: 'POST',
          body: { target },
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSettled: () => qc.invalidateQueries({ queryKey: PRINT_JOBS_KEY }),
  });
  if (!form) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(form);
  };
  return (
    <form
      className={`${cardCls} flex flex-col gap-3 p-4`}
      onSubmit={submit}
      data-testid="settings-printing"
    >
      <h3 className="text-base font-bold">{t('settings.printing.station')}</h3>
      <Field label={t('settings.printing.printer')}>
        <div className="flex flex-wrap gap-2">
          <input
            className={`${inputCls} min-w-0 flex-1`}
            value={form.receiptPrinter ?? ''}
            placeholder="tcp:192.168.1.50"
            onChange={(e) => setForm({ ...form, receiptPrinter: e.target.value })}
            data-testid="settings-printer"
          />
          <button
            type="button"
            className={secondaryBtn}
            disabled={!form.receiptPrinter || test.isPending}
            onClick={() => form.receiptPrinter && test.mutate(form.receiptPrinter)}
            data-testid="settings-printer-test"
          >
            <Printer size={16} aria-hidden="true" />
            {t('settings.printing.test')}
          </button>
        </div>
      </Field>
      <p className="text-sm text-muted">{t('settings.printing.printerHint')}</p>
      <Status
        ok={test.isSuccess ? t('print.sent') : null}
        error={test.isError ? errorText(test.error) : null}
      />
      <Field label={t('settings.printing.paperWidth')}>
        <select
          className={inputCls}
          value={form.paperWidth}
          onChange={(e) => setForm({ ...form, paperWidth: e.target.value === '58' ? 58 : 80 })}
          data-testid="settings-paper"
        >
          <option value={80}>80 mm</option>
          <option value={58}>58 mm</option>
        </select>
      </Field>
      <Field label={t('settings.printing.header')}>
        <textarea
          className={`${inputCls} min-h-20 py-2`}
          value={form.receiptHeader}
          maxLength={400}
          onChange={(e) => setForm({ ...form, receiptHeader: e.target.value })}
          placeholder={t('settings.printing.headerHint')}
          data-testid="settings-header"
        />
      </Field>
      <Field label={t('settings.printing.footer')}>
        <textarea
          className={`${inputCls} min-h-20 py-2`}
          value={form.receiptFooter}
          maxLength={400}
          onChange={(e) => setForm({ ...form, receiptFooter: e.target.value })}
          placeholder={t('settings.printing.footerHint')}
          data-testid="settings-footer"
        />
      </Field>
      <button
        type="submit"
        className={`${primaryBtn} self-start`}
        disabled={save.isPending}
        data-testid="settings-save"
      >
        {t('settings.save')}
      </button>
      <Status
        ok={save.isSuccess ? t('settings.saved') : null}
        error={save.isError ? errorText(save.error) : null}
      />
    </form>
  );
}

function PrepStationRow({ station }: { station: PrepStation }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { save } = useCatalogMutation();
  const [printer, setPrinter] = useState(station.printer ?? '');
  return (
    <li className="flex flex-col gap-1">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            entity: 'prep-stations',
            id: station.id,
            body: {
              name: station.name,
              warnMinutes: station.warnMinutes,
              lateMinutes: station.lateMinutes,
              sortOrder: station.sortOrder,
              printer: printer.trim() || null,
            },
          });
        }}
      >
        <Field label={station.name}>
          <input
            className={`${inputCls} min-w-56`}
            value={printer}
            placeholder={t('settings.printing.prepNone')}
            onChange={(e) => setPrinter(e.target.value)}
            data-testid={`prep-printer-${station.name}`}
          />
        </Field>
        <button type="submit" className={secondaryBtn} disabled={save.isPending}>
          {t('settings.save')}
        </button>
      </form>
      <Status
        ok={save.isSuccess ? t('settings.saved') : null}
        error={save.isError ? errorText(save.error) : null}
      />
    </li>
  );
}

function PrepPrinting() {
  const { t } = useTranslation();
  const { data: catalog } = useCatalog();
  if (!catalog) return null;
  return (
    <section className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="settings-prep">
      <h3 className="text-base font-bold">{t('settings.printing.prep')}</h3>
      <p className="text-sm text-muted">{t('settings.printing.prepHint')}</p>
      <ul className="flex flex-col gap-3">
        {catalog.prepStations.map((s) => (
          <PrepStationRow key={s.id} station={s} />
        ))}
      </ul>
    </section>
  );
}

/** Impressions non sorties : imprimante éteinte, papier vide… */
export function PendingPrints() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: jobs } = usePrintJobs();
  const retry = useMutation({
    mutationFn: (id: string) => api(`/api/print/jobs/${id}/retry`, { method: 'POST' }),
    onSettled: () => qc.invalidateQueries({ queryKey: PRINT_JOBS_KEY }),
  });
  return (
    <section className={`${cardCls} flex flex-col gap-3 p-4`} data-testid="settings-jobs">
      <h3 className="text-base font-bold">{t('settings.printing.pending')}</h3>
      {!jobs?.length ? (
        <p className="text-sm text-muted">{t('settings.printing.noPending')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {jobs.map((j) => (
            <li
              key={j.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sunken px-3 py-2"
            >
              <span className="flex flex-col text-sm">
                <strong>
                  {t(`settings.printing.kinds.${j.kind}`)} · {j.target}
                </strong>
                <span className="text-muted">
                  {j.status === 'failed'
                    ? t('settings.printing.failed', { count: j.attempts })
                    : t('settings.printing.waiting')}
                </span>
              </span>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => retry.mutate(j.id)}
                data-testid="print-retry"
              >
                {t('settings.printing.retry')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  return (
    <div className="flex w-full max-w-4xl flex-col gap-4 text-left" data-testid="settings-page">
      <PageHeader title={t('nav.settings')} subtitle={t('settings.subtitle')} icon={Settings} />
      <LicenceSettings />
      {/* Lot B — nom, coordonnées et logo */}
      <EstablishmentSettings />
      <StationPrinting />
      {/* E13 — appareil fiscal et factures en attente */}
      <FiscalSettings />
      <PrepPrinting />
      <PendingPrints />
      <StationsSettings />
      <DevicesSettings />
      {/* E12 — sauvegardes, restauration, mise à jour */}
      <BackupSettings />
    </div>
  );
}
