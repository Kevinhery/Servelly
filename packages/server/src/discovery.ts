/**
 * Découverte du poste principal sur le réseau local (E7, règle 1 ;
 * ARCHITECTURE §3). Le principal annonce sa présence toutes les 3 secondes
 * par diffusion UDP ; un poste à installer écoute quelques secondes et
 * propose les caisses principales trouvées. Repli : adresse + code saisis.
 * Rien ne sort du réseau local (adresse de diffusion 255.255.255.255).
 */
import { createSocket } from 'node:dgram';
import {
  DISCOVERY_PORT,
  discoveryAnnounceSchema,
  type DiscoveryAnnounce,
} from '@restokasa/shared';

export interface FoundPrincipal extends DiscoveryAnnounce {
  address: string;
  url: string;
}

/** Principal : annonce en boucle ; renvoie la fonction d'arrêt */
export function startAnnouncer(info: Omit<DiscoveryAnnounce, 'app'>, everyMs = 3000): () => void {
  const socket = createSocket({ type: 'udp4', reuseAddr: true });
  const message = Buffer.from(JSON.stringify({ app: 'servelly', ...info }));
  let timer: ReturnType<typeof setInterval> | undefined;
  socket.on('error', () => undefined);
  socket.bind(() => {
    try {
      socket.setBroadcast(true);
    } catch {
      return;
    }
    const send = () => socket.send(message, DISCOVERY_PORT, '255.255.255.255', () => undefined);
    send();
    timer = setInterval(send, everyMs);
  });
  return () => {
    clearInterval(timer);
    try {
      socket.close();
    } catch {
      // déjà fermé
    }
  };
}

/** Poste à installer : écoute les annonces pendant `waitMs` */
export function discoverPrincipals(waitMs = 3500): Promise<FoundPrincipal[]> {
  return new Promise((resolve) => {
    const found = new Map<string, FoundPrincipal>();
    const socket = createSocket({ type: 'udp4', reuseAddr: true });
    const finish = () => {
      try {
        socket.close();
      } catch {
        // déjà fermé
      }
      resolve([...found.values()]);
    };
    socket.on('error', finish);
    socket.on('message', (buf, rinfo) => {
      try {
        const a = discoveryAnnounceSchema.parse(JSON.parse(buf.toString('utf8')));
        found.set(`${rinfo.address}:${a.port}`, {
          ...a,
          address: rinfo.address,
          url: `http://${rinfo.address}:${a.port}`,
        });
      } catch {
        // annonce d'un autre logiciel : ignorée
      }
    });
    socket.bind(DISCOVERY_PORT, () => setTimeout(finish, waitMs));
  });
}
