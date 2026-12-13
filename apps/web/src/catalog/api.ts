import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogResponseSchema, type CatalogResponse } from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';

export const CATALOG_KEY = ['catalog'] as const;

export function useCatalog() {
  return useQuery({
    queryKey: CATALOG_KEY,
    queryFn: async (): Promise<CatalogResponse> =>
      catalogResponseSchema.parse(await api('/api/catalog')),
  });
}

export type CatalogEntity =
  | 'tax-rates'
  | 'prep-stations'
  | 'zones'
  | 'families'
  | 'products'
  | 'price-rules'
  | 'variants'
  | 'modifier-groups'
  | 'modifiers'
  | 'product-modifier-groups'
  | 'combos'
  | 'combo-slots'
  | 'combo-choices';

interface SaveArgs {
  entity: CatalogEntity;
  id?: string | null;
  body: unknown;
}

/**
 * Création / modification / suppression d'un élément du catalogue. Sans le
 * droit, la validation d'un responsable est demandée (F12.3).
 * Résultat `null` = l'utilisateur a annulé la validation.
 */
export function useCatalogMutation() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: CATALOG_KEY });
  const save = useMutation({
    mutationFn: ({ entity, id, body }: SaveArgs) =>
      withApproval((approvalToken) =>
        api<{ id: string }>(id ? `/api/catalog/${entity}/${id}` : `/api/catalog/${entity}`, {
          method: id ? 'PUT' : 'POST',
          body,
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: ({ entity, id }: { entity: CatalogEntity; id: string }) =>
      withApproval((approvalToken) =>
        api<null>(`/api/catalog/${entity}/${id}`, {
          method: 'DELETE',
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: done,
  });
  const availability = useMutation({
    mutationFn: ({ id, available }: { id: string; available: boolean }) =>
      withApproval((approvalToken) =>
        api(`/api/catalog/products/${id}/availability`, {
          method: 'PUT',
          body: { available },
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: done,
  });
  return { save, remove, availability };
}

/** Lot D — ajoute les familles et sous-familles proposées qui manquent (null : validation annulée) */
export function useStarterFamilies() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      withApproval((approvalToken) =>
        api<{ added: number }>('/api/catalog/starter-families', {
          method: 'POST',
          body: {},
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: CATALOG_KEY }),
  });
}
