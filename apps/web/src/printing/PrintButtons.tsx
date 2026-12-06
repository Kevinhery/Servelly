/**
 * Boutons d'impression (F3.7) : note avant paiement, ticket, facture nominative.
 * L'impression part dans la file du poste ; si l'imprimante est éteinte, le
 * document attend et la cloche le signale.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { Field, Modal, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { Printer } from '../components/icons';

export const PRINT_JOBS_KEY = ['print-jobs'] as const;

type Kind = 'bill' | 'receipt' | 'invoice';

function usePrint(ticketId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { kind: Kind; customer?: { name: string; lines: string[] } }) =>
      withApproval((approvalToken) =>
        api(`/api/tickets/${ticketId}/print`, {
          method: 'POST',
          body,
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSettled: () => qc.invalidateQueries({ queryKey: PRINT_JOBS_KEY }),
  });
}

function Feedback({ print }: { print: ReturnType<typeof usePrint> }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  if (print.isSuccess) {
    return (
      <p role="status" className="text-sm text-success-ink" data-testid="print-status">
        {t('print.sent')}
      </p>
    );
  }
  if (print.isError) {
    return (
      <p role="alert" className="text-sm text-danger-ink" data-testid="print-status">
        {errorText(print.error)}
      </p>
    );
  }
  return null;
}

/** Note avant paiement, sur une addition ouverte. */
export function PrintBillButton({ ticketId }: { ticketId: string }) {
  const { t } = useTranslation();
  const print = usePrint(ticketId);
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        className={secondaryBtn}
        disabled={print.isPending}
        onClick={() => print.mutate({ kind: 'bill' })}
        data-testid="print-bill"
      >
        <Printer size={16} aria-hidden="true" />
        {t('print.bill')}
      </button>
      <Feedback print={print} />
    </div>
  );
}

/** Ticket (ou duplicata) et facture nominative d'une addition payée. */
export function PaidPrintButtons({ ticketId }: { ticketId: string }) {
  const { t } = useTranslation();
  const print = usePrint(ticketId);
  const [invoice, setInvoice] = useState(false);
  const [name, setName] = useState('');
  const [extra, setExtra] = useState('');
  return (
    <>
      <button
        type="button"
        className={secondaryBtn}
        disabled={print.isPending}
        onClick={() => print.mutate({ kind: 'receipt' })}
        data-testid="print-receipt"
      >
        <Printer size={16} aria-hidden="true" />
        {t('print.receipt')}
      </button>
      <button
        type="button"
        className={secondaryBtn}
        onClick={() => setInvoice(true)}
        data-testid="print-invoice"
      >
        {t('print.invoice')}
      </button>
      <div className="basis-full">
        <Feedback print={print} />
      </div>
      {invoice && (
        <Modal title={t('print.invoice')} onClose={() => setInvoice(false)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              print.mutate(
                {
                  kind: 'invoice',
                  customer: {
                    name: name.trim(),
                    lines: extra
                      .split('\n')
                      .map((l) => l.trim())
                      .filter(Boolean)
                      .slice(0, 4),
                  },
                },
                { onSuccess: () => setInvoice(false) },
              );
            }}
          >
            <Field label={t('print.customerName')}>
              <input
                className={inputCls}
                value={name}
                maxLength={120}
                onChange={(e) => setName(e.target.value)}
                data-testid="invoice-name"
                autoFocus
              />
            </Field>
            <Field label={t('print.customerDetails')}>
              <textarea
                className={`${inputCls} min-h-20 py-2`}
                value={extra}
                maxLength={480}
                onChange={(e) => setExtra(e.target.value)}
                placeholder={t('print.customerDetailsHint')}
              />
            </Field>
            <button
              type="submit"
              className={primaryBtn}
              disabled={!name.trim() || print.isPending}
              data-testid="invoice-submit"
            >
              {t('print.printInvoice')}
            </button>
            <Feedback print={print} />
          </form>
        </Modal>
      )}
    </>
  );
}
