import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { floorResponseSchema, type FloorResponse, type TableInput } from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';

export const FLOOR_KEY = ['floor'] as const;

export function useFloor() {
  return useQuery({
    queryKey: FLOOR_KEY,
    queryFn: async (): Promise<FloorResponse> => floorResponseSchema.parse(await api('/api/floor')),
  });
}

/** Ajout / modification / suppression d'une table (droit settings.manage, sinon validation). */
export function useTableMutation() {
  const client = useQueryClient();
  const done = () => client.invalidateQueries({ queryKey: FLOOR_KEY });
  const save = useMutation({
    mutationFn: ({ id, body }: { id?: string; body: TableInput }) =>
      withApproval((approvalToken) =>
        api<{ id: string }>(id ? `/api/floor/tables/${id}` : '/api/floor/tables', {
          method: id ? 'PUT' : 'POST',
          body,
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      withApproval((approvalToken) =>
        api<null>(`/api/floor/tables/${id}`, {
          method: 'DELETE',
          ...(approvalToken ? { approvalToken } : {}),
        }),
      ),
    onSuccess: done,
  });
  return { save, remove };
}
