/**
 * Canal temps réel /ws : diffuse les événements (rupture, catalogue modifié…)
 * à tous les écrans connectés sur le réseau local (F7.7 : < 2 s).
 */
import type { RealtimeEvent } from '@restokasa/shared';

/** Ce dont le hub a besoin d'une connexion WebSocket */
export interface RealtimeSocket {
  readonly readyState: number;
  send(data: string): void;
  on(event: 'close' | 'error', listener: () => void): unknown;
}

export interface RealtimeHub {
  add(socket: RealtimeSocket): void;
  broadcast(event: RealtimeEvent): void;
  readonly size: number;
}

const OPEN = 1;

export function createRealtimeHub(): RealtimeHub {
  const sockets = new Set<RealtimeSocket>();
  return {
    add(socket) {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => sockets.delete(socket));
    },
    broadcast(event) {
      const message = JSON.stringify(event);
      for (const socket of sockets) {
        if (socket.readyState === OPEN) socket.send(message);
      }
    },
    get size() {
      return sockets.size;
    },
  };
}
