/**
 * Transports d'impression (ARCHITECTURE §4) : réseau (port 9100), spouleur
 * Windows en mode RAW (USB), fichier (tests, poste sans imprimante).
 * Uniquement le réseau local : aucun appel vers Internet.
 */
import { execFile } from 'node:child_process';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface PrinterTransport {
  /** Envoie le flux ; rejette si l'imprimante est injoignable (la file réessaiera). */
  send(data: Uint8Array): Promise<void>;
}

/** Imprimante réseau : flux brut sur TCP, port 9100 par défaut. */
export class TcpTransport implements PrinterTransport {
  constructor(
    private readonly host: string,
    private readonly port = 9100,
    private readonly timeoutMs = 5000,
  ) {}

  send(data: Uint8Array): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = new Socket();
      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (err) reject(err);
        else resolve();
      };
      socket.setTimeout(this.timeoutMs, () => done(new Error('PRINTER_TIMEOUT')));
      socket.once('error', (err) => done(err));
      socket.connect(this.port, this.host, () => {
        socket.end(data, () => done());
      });
    });
  }
}

/** Écrit le flux à la suite d'un fichier (aperçu, tests, démonstration). */
export class FileTransport implements PrinterTransport {
  constructor(private readonly path: string) {}

  async send(data: Uint8Array): Promise<void> {
    await appendFile(this.path, data);
  }
}

/**
 * Imprimante USB sous Windows : le flux part en RAW vers l'imprimante
 * partagée (`\\localhost\<partage>`), sans pilote graphique.
 */
export class WindowsRawTransport implements PrinterTransport {
  constructor(private readonly shareName: string) {
    if (!/^[\w .-]{1,80}$/.test(shareName)) throw new Error('PRINTER_SHARE_INVALID');
  }

  async send(data: Uint8Array): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'servelly-print-'));
    const file = join(dir, 'job.bin');
    try {
      await writeFile(file, data);
      await new Promise<void>((resolve, reject) => {
        execFile(
          'cmd.exe',
          ['/d', '/c', 'copy', '/b', file, `\\\\localhost\\${this.shareName}`],
          { windowsHide: true, timeout: 15000 },
          (err) => (err ? reject(err) : resolve()),
        );
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
