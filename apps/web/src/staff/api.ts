/** Personnel (F12.1, F12.2) — accès au serveur ; les droits sont vérifiés par le serveur */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  staffListSchema,
  staffMemberSchema,
  staffPermissionsSchema,
  type PermissionKey,
  type StaffCreate,
  type StaffUpdate,
} from '@restokasa/shared';
import { api } from '../api';
import { withApproval } from '../auth/approval';

export const STAFF_KEY = ['staff'] as const;

export function useStaff() {
  return useQuery({
    queryKey: STAFF_KEY,
    queryFn: async () => staffListSchema.parse(await api('/api/staff')),
  });
}

const send = (path: string, method: 'POST' | 'PUT', body?: unknown) =>
  withApproval(async (approvalToken) =>
    staffMemberSchema.parse(
      await api(path, {
        method,
        ...(body !== undefined ? { body } : {}),
        ...(approvalToken ? { approvalToken } : {}),
      }),
    ),
  );

export function useStaffMutation() {
  const qc = useQueryClient();
  const opts = {
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: STAFF_KEY }),
        // Tuiles de l'écran de connexion
        qc.invalidateQueries({ queryKey: ['auth', 'users'] }),
      ]),
  };
  return {
    create: useMutation({
      mutationFn: (body: StaffCreate) => send('/api/staff', 'POST', body),
      ...opts,
    }),
    update: useMutation({
      mutationFn: ({ id, body }: { id: string; body: StaffUpdate }) =>
        send(`/api/staff/${id}`, 'PUT', body),
      ...opts,
    }),
    pin: useMutation({
      mutationFn: ({ id, pin }: { id: string; pin: string }) =>
        send(`/api/staff/${id}/pin`, 'POST', { pin }),
      ...opts,
    }),
    badge: useMutation({
      mutationFn: ({ id, badge }: { id: string; badge: string | null }) =>
        send(`/api/staff/${id}/badge`, 'POST', { badge }),
      ...opts,
    }),
    active: useMutation({
      mutationFn: ({ id, active }: { id: string; active: boolean }) =>
        send(`/api/staff/${id}/${active ? 'reactivate' : 'deactivate'}`, 'POST'),
      ...opts,
    }),
  };
}

/** Lot 2 — droits d'une personne (modèle du rôle, écarts, résultat) */
export function useStaffPermissions(id: string) {
  return useQuery({
    queryKey: [...STAFF_KEY, 'permissions', id],
    queryFn: async () => staffPermissionsSchema.parse(await api(`/api/staff/${id}/permissions`)),
  });
}

export function useSaveStaffPermissions(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (permissions: PermissionKey[]) =>
      withApproval(async (approvalToken) =>
        staffPermissionsSchema.parse(
          await api(`/api/staff/${id}/permissions`, {
            method: 'PUT',
            body: { permissions },
            ...(approvalToken ? { approvalToken } : {}),
          }),
        ),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: STAFF_KEY }),
  });
}
