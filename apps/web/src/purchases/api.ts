/**
 * E9 — achats et fournisseurs : accès au serveur. Totaux, dettes et coûts
 * viennent du serveur ; l'interface n'additionne pas d'argent.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fromAlertsResultSchema,
  goodsReceiptListSchema,
  goodsReceiptSchema,
  purchaseOrderListSchema,
  purchaseOrderSchema,
  supplierAccountSchema,
  supplierListSchema,
  supplierPriceListSchema,
  supplierSchema,
  type GoodsReceiptInput,
  type PurchaseOrderInput,
  type SupplierInput,
  type SupplierInvoiceInput,
  type SupplierPaymentInput,
  type SupplierProductInput,
  type SupplierReturnInput,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { STOCK_KEY } from '../stock/api';

export const PURCHASES_KEY = ['purchases'] as const;

export function useSuppliers(enabled = true) {
  return useQuery({
    queryKey: [...PURCHASES_KEY, 'suppliers'],
    queryFn: async () => supplierListSchema.parse(await api('/api/purchases/suppliers')),
    enabled,
  });
}

export function useSupplierAccount(id: string | null) {
  return useQuery({
    queryKey: [...PURCHASES_KEY, 'account', id],
    queryFn: async () =>
      supplierAccountSchema.parse(await api(`/api/purchases/suppliers/${id}/account`)),
    enabled: Boolean(id),
  });
}

export function useSupplierPrices(id: string | null, stockItemId: string | null) {
  return useQuery({
    queryKey: [...PURCHASES_KEY, 'prices', id, stockItemId],
    queryFn: async () =>
      supplierPriceListSchema.parse(
        await api(`/api/purchases/suppliers/${id}/prices?stockItemId=${stockItemId}`),
      ),
    enabled: Boolean(id && stockItemId),
  });
}

export function useOrders() {
  return useQuery({
    queryKey: [...PURCHASES_KEY, 'orders'],
    queryFn: async () => purchaseOrderListSchema.parse(await api('/api/purchases/orders')),
  });
}

export function useReceipts() {
  return useQuery({
    queryKey: [...PURCHASES_KEY, 'receipts'],
    queryFn: async () => goodsReceiptListSchema.parse(await api('/api/purchases/receipts')),
  });
}

/** Écriture avec validation d'un responsable si le droit manque (F12.3) */
function send<T>(path: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown) {
  return withApproval((approvalToken) =>
    api<T>(path, {
      method,
      ...(body !== undefined ? { body } : {}),
      ...(approvalToken ? { approvalToken } : {}),
    }),
  );
}

export function usePurchaseMutation() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: PURCHASES_KEY });
    void qc.invalidateQueries({ queryKey: STOCK_KEY });
    void qc.invalidateQueries({ queryKey: ['cash'] });
  };
  const opts = { onSuccess: refresh };
  return {
    saveSupplier: useMutation({
      mutationFn: async ({ id, body }: { id?: string; body: SupplierInput }) => {
        const res = await send(
          id ? `/api/purchases/suppliers/${id}` : '/api/purchases/suppliers',
          id ? 'PUT' : 'POST',
          body,
        );
        return res ? supplierSchema.parse(res) : null;
      },
      ...opts,
    }),
    removeSupplier: useMutation({
      mutationFn: (id: string) => send(`/api/purchases/suppliers/${id}`, 'DELETE'),
      ...opts,
    }),
    saveProduct: useMutation({
      mutationFn: ({ id, body }: { id: string; body: SupplierProductInput }) =>
        send(`/api/purchases/suppliers/${id}/products`, 'PUT', body),
      ...opts,
    }),
    removeProduct: useMutation({
      mutationFn: ({ id, productId }: { id: string; productId: string }) =>
        send(`/api/purchases/suppliers/${id}/products/${productId}`, 'DELETE'),
      ...opts,
    }),
    saveOrder: useMutation({
      mutationFn: async ({ id, body }: { id?: string; body: PurchaseOrderInput }) => {
        const res = await send(
          id ? `/api/purchases/orders/${id}` : '/api/purchases/orders',
          id ? 'PUT' : 'POST',
          body,
        );
        return res ? purchaseOrderSchema.parse(res) : null;
      },
      ...opts,
    }),
    orderAction: useMutation({
      mutationFn: ({ id, action }: { id: string; action: 'send' | 'cancel' | 'print' }) =>
        send<{ printed?: boolean }>(`/api/purchases/orders/${id}/${action}`, 'POST', {}),
      ...opts,
    }),
    fromAlerts: useMutation({
      mutationFn: async () => {
        const res = await send('/api/purchases/orders/from-alerts', 'POST', {});
        return res ? fromAlertsResultSchema.parse(res) : null;
      },
      ...opts,
    }),
    receive: useMutation({
      mutationFn: async (body: GoodsReceiptInput) => {
        const res = await send('/api/purchases/receipts', 'POST', body);
        return res ? goodsReceiptSchema.parse(res) : null;
      },
      ...opts,
    }),
    giveBack: useMutation({
      mutationFn: (body: SupplierReturnInput) => send('/api/purchases/returns', 'POST', body),
      ...opts,
    }),
    invoice: useMutation({
      mutationFn: (body: SupplierInvoiceInput) => send('/api/purchases/invoices', 'POST', body),
      ...opts,
    }),
    pay: useMutation({
      mutationFn: (body: SupplierPaymentInput) => send('/api/purchases/payments', 'POST', body),
      ...opts,
    }),
  };
}
