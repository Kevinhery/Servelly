/**
 * E11 (règles 6, 7, 11) — commandes des clients (menu QR, borne) en attente :
 * un bouton avec le nombre, une sonnerie à l'arrivée, et la liste où le
 * serveur accepte (quantités corrigées) ou refuse avec un motif.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { customerOrderSchema, formatMoney, type CustomerOrder } from '@restokasa/shared';
import { api } from '../api';
import { useCan } from '../auth/store';
import { Modal, dangerBtn, inputCls, primaryBtn, secondaryBtn, useErrorText } from '../catalog/ui';
import { BellRing } from '../components/icons';
import { useProfileBase } from '../components/Sidebar';
import { chime } from '../kitchen/readyAlert';
import { useUiStore } from '../store';

export const CUSTOMER_ORDERS_KEY = ['customer-orders'] as const;

function useCustomerOrders(enabled: boolean) {
  return useQuery({
    queryKey: CUSTOMER_ORDERS_KEY,
    queryFn: async () => customerOrderSchema.array().parse(await api('/api/customer-orders')),
    enabled,
    refetchInterval: 30_000,
  });
}

export function CustomerOrdersButton() {
  const { t } = useTranslation();
  const can = useCan();
  const module = useUiStore((s) => s.module);
  const enabled = can('pos.sell') && module !== 'stay';
  const { data: orders = [] } = useCustomerOrders(enabled);
  const [open, setOpen] = useState(false);
  const seen = useRef<Set<string> | null>(null);

  // Sonnerie et vibration pour chaque nouvelle commande (pas au premier chargement)
  useEffect(() => {
    const ids = new Set(orders.map((o) => o.id));
    if (seen.current && orders.some((o) => !seen.current?.has(o.id))) {
      navigator.vibrate?.([200, 100, 200]);
      chime();
    }
    seen.current = ids;
  }, [orders]);

  if (!enabled || orders.length === 0) return null;
  return (
    <>
      <button
        type="button"
        data-testid="customer-orders-button"
        onClick={() => setOpen(true)}
        className="fixed right-4 top-20 z-40 flex min-h-12 items-center gap-2 rounded-full bg-accent px-5 text-base font-bold text-on-accent shadow-lg active:scale-95"
      >
        <BellRing className="h-5 w-5" aria-hidden />
        {t('customerOrders.button', { count: orders.length })}
      </button>
      {open && <CustomerOrdersDialog orders={orders} onClose={() => setOpen(false)} />}
    </>
  );
}

function CustomerOrdersDialog({
  orders,
  onClose,
}: {
  orders: CustomerOrder[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal title={t('customerOrders.title')} onClose={onClose}>
      <ul className="flex flex-col gap-3" data-testid="customer-orders">
        {orders.map((o) => (
          <OrderCard key={o.id} order={o} onDone={onClose} />
        ))}
      </ul>
    </Modal>
  );
}

function OrderCard({ order, onDone }: { order: CustomerOrder; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const base = useProfileBase();
  const client = useQueryClient();
  const [qty, setQty] = useState(() => order.items.map((i) => (i.available ? i.quantity : 0)));
  const [refusing, setRefusing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = () => client.invalidateQueries({ queryKey: CUSTOMER_ORDERS_KEY });
  const accept = useMutation({
    mutationFn: () =>
      api<{ ticketId: string }>(`/api/customer-orders/${order.id}/accept`, {
        method: 'POST',
        body: {
          items: order.items.map((i, k) => ({
            productId: i.productId,
            variantId: i.variantId,
            quantity: qty[k] ?? 0,
          })),
        },
      }),
    onSuccess: (r) => {
      void done();
      onDone();
      // Le serveur envoie ensuite en cuisine depuis l'addition, comme d'habitude
      navigate(`${base}/ticket/${r.ticketId}`);
    },
    onError: (err) => setError(errorText(err)),
  });
  const refuse = useMutation({
    mutationFn: (reason: string) =>
      api(`/api/customer-orders/${order.id}/refuse`, { method: 'POST', body: { reason } }),
    onSuccess: () => void done(),
    onError: (err) => setError(errorText(err)),
  });
  const where =
    order.source === 'qr'
      ? t('order.tableTitle', { name: order.tableName ?? '' })
      : t('customerOrders.kiosk', { label: order.label ?? `#${order.number}` });
  const time = new Date(order.createdAt).toLocaleTimeString(i18n.language, {
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <li
      className="flex flex-col gap-2 rounded-xl border border-line p-3"
      data-testid={`customer-order-${order.number}`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <strong className="text-lg">{where}</strong>
        <span className="text-sm text-muted">
          n° {order.number} · {time}
        </span>
      </div>
      <ul className="flex flex-col gap-1">
        {order.items.map((it, k) => (
          <li key={`${it.productId}-${it.variantId ?? ''}`} className="flex items-center gap-2">
            <button
              type="button"
              className={`${secondaryBtn} h-10 w-10 px-0`}
              aria-label="-"
              onClick={() => setQty(qty.map((q, j) => (j === k ? Math.max(0, q - 1) : q)))}
            >
              −
            </button>
            <span className="w-8 text-center font-bold" data-testid="customer-order-qty">
              {qty[k]}
            </span>
            <button
              type="button"
              className={`${secondaryBtn} h-10 w-10 px-0`}
              aria-label="+"
              onClick={() => setQty(qty.map((q, j) => (j === k ? Math.min(99, q + 1) : q)))}
            >
              +
            </button>
            <span className={`flex-1 ${it.available ? '' : 'text-muted line-through'}`}>
              {it.name}
            </span>
            <span className="text-sm text-muted">
              {formatMoney(it.unitPrice * (qty[k] ?? 0), it.currency, i18n.language)}
            </span>
          </li>
        ))}
      </ul>
      {order.note && <p className="rounded-lg bg-sunken p-2 text-sm">« {order.note} »</p>}
      {refusing !== null ? (
        <div className="flex flex-wrap gap-2">
          <input
            className={`${inputCls} flex-1`}
            placeholder={t('customerOrders.reason')}
            data-testid="customer-order-reason"
            value={refusing}
            maxLength={200}
            onChange={(e) => setRefusing(e.target.value)}
          />
          <button
            type="button"
            className={dangerBtn}
            data-testid="customer-order-refuse-confirm"
            disabled={refusing.trim().length < 3 || refuse.isPending}
            onClick={() => refuse.mutate(refusing.trim())}
          >
            {t('customerOrders.refuse')}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={secondaryBtn} onClick={() => setRefusing('')}>
            {t('customerOrders.refuse')}
          </button>
          <button
            type="button"
            className={primaryBtn}
            data-testid="customer-order-accept"
            disabled={qty.every((q) => q === 0) || accept.isPending}
            onClick={() => accept.mutate()}
          >
            {t('customerOrders.accept')}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </li>
  );
}
