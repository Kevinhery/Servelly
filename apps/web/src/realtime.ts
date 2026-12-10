import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { realtimeEventSchema, type CatalogResponse, type RealtimeEvent } from '@restokasa/shared';
import { CATALOG_KEY } from './catalog/api';
import { FLOOR_KEY } from './floor/api';
import { CUSTOMERS_KEY, DASHBOARD_KEY, PAID_KEY, RATE_KEY, checkoutKey } from './payments/api';
import { TICKETS_KEY, ticketKey } from './sales/api';
import { useAuthStore } from './auth/store';
import { deviceToken } from './devices/token';
import { notifyReady } from './kitchen/readyAlert';

export const KITCHEN_KEY = ['kitchen'] as const;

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
      void client.invalidateQueries({ queryKey: checkoutKey(event.ticketId) });
      void client.invalidateQueries({ queryKey: ['cash'] });
      // F1.2 — le tableau de bord suit chaque vente en temps réel
      void client.invalidateQueries({ queryKey: DASHBOARD_KEY });
      void client.invalidateQueries({ queryKey: PAID_KEY });
      void client.invalidateQueries({ queryKey: CUSTOMERS_KEY });
      // E8 — une vente ou une annulation fait bouger le stock
      void client.invalidateQueries({ queryKey: ['stock'] });
      break;
    case 'rate.changed':
      void client.invalidateQueries({ queryKey: RATE_KEY });
      break;
    case 'cash.changed':
      void client.invalidateQueries({ queryKey: ['cash'] });
      break;
    case 'stock.changed':
      void client.invalidateQueries({ queryKey: ['stock'] });
      break;
    case 'purchases.changed':
      // E9 — fournisseurs, commandes, réceptions, comptes clients
      void client.invalidateQueries({ queryKey: ['purchases'] });
      void client.invalidateQueries({ queryKey: CUSTOMERS_KEY });
      break;
    case 'orders.changed':
      // E11 — commandes du menu QR et de la borne
      void client.invalidateQueries({ queryKey: ['customer-orders'] });
      break;
    case 'stay.changed':
      void client.invalidateQueries({ queryKey: ['stay'] });
      break;
    case 'kitchen.changed':
      void client.invalidateQueries({ queryKey: KITCHEN_KEY });
      break;
    case 'kitchen.ready':
      // F4.4 — seul le serveur qui a pris la commande est prévenu
      if (useAuthStore.getState().session?.user.id === event.waiterId) notifyReady(event);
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
      // F2.12 — un appareil appairé présente son jeton (pas d'en-tête possible ici)
      const device = deviceToken();
      const query = device ? `?device=${encodeURIComponent(device)}` : '';
      socket = new WebSocket(`${scheme}://${window.location.host}/ws${query}`);
      socket.onopen = () => {
        if (connectedOnce) {
          void client.invalidateQueries({ queryKey: CATALOG_KEY });
          void client.invalidateQueries({ queryKey: FLOOR_KEY });
          void client.invalidateQueries({ queryKey: ['ticket'] });
          void client.invalidateQueries({ queryKey: TICKETS_KEY });
          void client.invalidateQueries({ queryKey: KITCHEN_KEY });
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
