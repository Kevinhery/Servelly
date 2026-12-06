import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { realtimeEventSchema, type CatalogResponse, type RealtimeEvent } from '@restokasa/shared';
import { CATALOG_KEY } from './catalog/api';
import { FLOOR_KEY } from './floor/api';
import { TICKETS_KEY, ticketKey } from './sales/api';

/**
 * Canal temps réel avec le serveur local (/ws, même origine).
 * F7.7 : une rupture déclarée sur un poste disparaît de tous les écrans.
 * Reconnexion automatique ; à chaque reconnexion le catalogue est rechargé
 * (événements manqués pendant la coupure).
 */
export function applyRealtimeEvent(client: QueryClient, event: RealtimeEvent): void {
  switch (event.type) {
    case 'product.availability':
      client.setQueryData<CatalogResponse>(CATALOG_KEY, (old) =>
        old
          ? {
              ...old,
              products: old.products.map((p) =>
                p.id === event.productId ? { ...p, available: event.available } : p,
              ),
            }
          : old,
      );
      break;
    case 'catalog.changed':
      void client.invalidateQueries({ queryKey: CATALOG_KEY });
      break;
    case 'floor.changed':
      void client.invalidateQueries({ queryKey: FLOOR_KEY });
      void client.invalidateQueries({ queryKey: TICKETS_KEY });
      break;
    case 'ticket.changed':
      void client.invalidateQueries({ queryKey: ticketKey(event.ticketId) });
      break;
    case 'hello':
      break;
  }
}

const RETRY_MS = 2_000;

export function useRealtime(enabled: boolean): void {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let socket: WebSocket | null = null;
    let retry: number | undefined;
    let stopped = false;
    let connectedOnce = false;

    const connect = () => {
      const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${scheme}://${window.location.host}/ws`);
      socket.onopen = () => {
        if (connectedOnce) {
          void client.invalidateQueries({ queryKey: CATALOG_KEY });
          void client.invalidateQueries({ queryKey: FLOOR_KEY });
          void client.invalidateQueries({ queryKey: ['ticket'] });
          void client.invalidateQueries({ queryKey: TICKETS_KEY });
        }
        connectedOnce = true;
      };
      socket.onmessage = (message) => {
        try {
          const parsed = realtimeEventSchema.safeParse(JSON.parse(String(message.data)));
          if (parsed.success) applyRealtimeEvent(client, parsed.data);
        } catch {
          // message illisible : ignoré
        }
      };
      socket.onclose = () => {
        if (!stopped) retry = window.setTimeout(connect, RETRY_MS);
      };
    };
    connect();
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      socket?.close();
    };
  }, [client, enabled]);
}
