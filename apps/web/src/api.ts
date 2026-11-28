import { useQuery } from '@tanstack/react-query';
import { healthResponseSchema, type HealthResponse } from '@restokasa/shared';

/**
 * Le client parle uniquement au serveur local, par une adresse relative
 * (même origine). Aucun appel vers Internet.
 */
export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return healthResponseSchema.parse(await res.json());
}

export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    refetchInterval: 5_000,
    retry: false,
  });
}
