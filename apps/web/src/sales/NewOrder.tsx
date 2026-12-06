import { ConciergeBell, ShoppingBag, Wine } from '../components/icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DiningTable } from '@restokasa/shared';
import { Modal, inputCls, primaryBtn } from '../catalog/ui';
import { useFloor } from '../floor/api';
import { CoversDialog, useOpenTicket } from '../floor/FloorService';
import { useOpenTickets } from './api';

const choiceCls =
  'flex min-h-24 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-line bg-surface p-3 ' +
  'text-base font-bold transition-colors hover:border-primary active:scale-95';

/**
 * F16.6 — « + Ajouter » hors d'une addition (accueil, recherche) : un toucher
 * pour choisir Comptoir, Table ou Onglet, puis l'écran de commande s'ouvre
 * avec le produit déjà ajouté (décision de Nygma du 6 décembre 2026).
 */
export function NewOrderDialog({
  productId,
  onClose,
}: {
  /** Produit à ajouter dès l'ouverture (facultatif) */
  productId?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data: floor } = useFloor();
  const { data: tickets = [] } = useOpenTickets();
  const { openTicket, error } = useOpenTicket();
  const [step, setStep] = useState<'choose' | 'table' | 'tab'>('choose');
  const [table, setTable] = useState<DiningTable | null>(null);
  const [tabName, setTabName] = useState('');
  const busy = new Set(tickets.map((x) => x.tableId).filter(Boolean));

  if (table) {
    return (
      <CoversDialog
        table={table}
        onClose={() => setTable(null)}
        onOpen={(covers) =>
          void openTicket({ type: 'table', tableId: table.id, covers }, productId)
        }
      />
    );
  }

  return (
    <Modal title={t('newOrder.title')} onClose={onClose}>
      <div className="flex flex-col gap-4" data-testid="new-order">
        {step === 'choose' && (
          <div className="grid grid-cols-3 gap-3">
            <button
              type="button"
              className={choiceCls}
              data-testid="new-order-counter"
              onClick={() => void openTicket({ type: 'counter' }, productId)}
            >
              <ShoppingBag size={30} aria-hidden="true" />
              {t('newOrder.counter')}
            </button>
            <button
              type="button"
              className={choiceCls}
              data-testid="new-order-table"
              onClick={() => setStep('table')}
            >
              <ConciergeBell size={30} aria-hidden="true" />
              {t('newOrder.table')}
            </button>
            <button
              type="button"
              className={choiceCls}
              data-testid="new-order-tab"
              onClick={() => setStep('tab')}
            >
              <Wine size={30} aria-hidden="true" />
              {t('newOrder.tab')}
            </button>
          </div>
        )}
        {step === 'table' && (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4" data-testid="new-order-tables">
            {floor?.tables.map((tb) => {
              const taken = busy.has(tb.id);
              return (
                <button
                  key={tb.id}
                  type="button"
                  data-testid={`new-order-table-${tb.name}`}
                  className={`min-h-16 rounded-2xl text-lg font-bold text-white active:scale-95 ${taken ? 'bg-primary' : 'bg-success'}`}
                  onClick={() => {
                    const open = tickets.find((x) => x.tableId === tb.id);
                    if (open)
                      void openTicket({ type: 'table', tableId: tb.id, covers: 1 }, productId);
                    else setTable(tb);
                  }}
                >
                  {tb.name}
                </button>
              );
            })}
          </div>
        )}
        {step === 'tab' && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const name = tabName.trim();
              if (name) void openTicket({ type: 'tab', tabName: name }, productId);
            }}
          >
            <input
              className={inputCls}
              autoFocus
              required
              maxLength={40}
              placeholder={t('order.tabHint')}
              value={tabName}
              onChange={(e) => setTabName(e.target.value)}
              data-testid="new-order-tab-name"
            />
            <button type="submit" className={primaryBtn}>
              {t('order.openTab')}
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="text-base text-danger-ink">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
