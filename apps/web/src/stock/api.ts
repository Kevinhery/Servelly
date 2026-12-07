/**
 * E8 — stock : accès au serveur. Aucun calcul d'argent ici : coûts, valeurs,
 * marges et propositions de commande viennent du serveur.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  inventoryListSchema,
  inventoryViewSchema,
  productMarginListSchema,
  recipeListSchema,
  stockMovementListSchema,
  stockOverviewSchema,
  type RecipeInput,
  type StockItemInput,
  type StockMovementInput,
  type StockTransferInput,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';
import { CATALOG_KEY } from '../catalog/api';

export const STOCK_KEY = ['stock'] as const;

export function useStock(enabled = true) {
  return useQuery({
    queryKey: [...STOCK_KEY, 'overview'],
    queryFn: async () => stockOverviewSchema.parse(await api('/api/stock')),
    enabled,
    staleTime: 30_000,
  });
}

export function useRecipes() {
  return useQuery({
    queryKey: [...STOCK_KEY, 'recipes'],
    queryFn: async () => recipeListSchema.parse(await api('/api/stock/recipes')),
  });
}

export function useMovements(stockItemId?: string) {
  return useQuery({
    queryKey: [...STOCK_KEY, 'movements', stockItemId ?? 'all'],
    queryFn: async () =>
      stockMovementListSchema.parse(
        await api(`/api/stock/movements${stockItemId ? `?stockItemId=${stockItemId}` : ''}`),
      ),
  });
}

export function useInventories() {
  return useQuery({
    queryKey: [...STOCK_KEY, 'inventories'],
    queryFn: async () => inventoryListSchema.parse(await api('/api/stock/inventories')),
  });
}

export function useInventory(id: string | null) {
  return useQuery({
    queryKey: [...STOCK_KEY, 'inventory', id],
    queryFn: async () => inventoryViewSchema.parse(await api(`/api/stock/inventories/${id}`)),
    enabled: Boolean(id),
  });
}

export function useMargins(enabled = true) {
  return useQuery({
    queryKey: [...STOCK_KEY, 'margins'],
    queryFn: async () => productMarginListSchema.parse(await api('/api/stock/margins')),
    enabled,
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

export function useStockMutation() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: STOCK_KEY });
    void qc.invalidateQueries({ queryKey: CATALOG_KEY });
  };
  const opts = { onSuccess: refresh };
  return {
    saveItem: useMutation({
      mutationFn: ({ id, body }: { id?: string; body: StockItemInput }) =>
        send(id ? `/api/stock/items/${id}` : '/api/stock/items', id ? 'PUT' : 'POST', body),
      ...opts,
    }),
    removeItem: useMutation({
      mutationFn: (id: string) => send(`/api/stock/items/${id}`, 'DELETE'),
      ...opts,
    }),
    saveWarehouse: useMutation({
      mutationFn: (body: { name: string; isDefault?: boolean }) =>
        send('/api/stock/warehouses', 'POST', body),
      ...opts,
    }),
    saveRecipe: useMutation({
      mutationFn: (body: RecipeInput) => send('/api/stock/recipes', 'PUT', body),
      ...opts,
    }),
    move: useMutation({
      mutationFn: (body: StockMovementInput) => send('/api/stock/movements', 'POST', body),
      ...opts,
    }),
    transfer: useMutation({
      mutationFn: (body: StockTransferInput) => send('/api/stock/transfers', 'POST', body),
      ...opts,
    }),
    startInventory: useMutation({
      mutationFn: async (warehouseId: string) => {
        const res = await send('/api/stock/inventories', 'POST', { warehouseId });
        return res ? inventoryViewSchema.parse(res) : null;
      },
      ...opts,
    }),
    count: useMutation({
      mutationFn: ({
        id,
        stockItemId,
        counted,
      }: {
        id: string;
        stockItemId: string;
        counted: number;
      }) => send(`/api/stock/inventories/${id}/counts`, 'PUT', { stockItemId, counted }),
      ...opts,
    }),
    validateInventory: useMutation({
      mutationFn: (id: string) => send(`/api/stock/inventories/${id}/validate`, 'POST', {}),
      ...opts,
    }),
    cancelInventory: useMutation({
      mutationFn: (id: string) => send(`/api/stock/inventories/${id}/cancel`, 'POST', {}),
      ...opts,
    }),
  };
}
