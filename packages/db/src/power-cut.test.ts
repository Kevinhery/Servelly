import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { verifyAuditChain } from './audit';
import { openDatabase } from './connection';
import { customer, syncOutbox } from './schema';

/**
 * R3 (NF1.3) — couper le courant juste après un encaissement : le processus
 * est tué brutalement (SIGKILL) dès que la transaction est validée, sans
 * fermeture de la base. Au redémarrage, la vente est là, avec son entrée
 * d'audit et son entrée d'envoi aux autres postes (WAL + synchronous=FULL).
 */
describe('R3 coupure de courant', () => {
  it('une vente validée est retrouvée au redémarrage', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'servelly-r3-'));
    const path = join(dir, 'caisse.db');
    try {
      openDatabase(path).close(); // migrations appliquées une fois
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(new URL('./power-cut.child.ts', import.meta.url)), path, 'Vente R3'],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      await new Promise<void>((resolve, reject) => {
        let out = '';
        let err = '';
        child.stderr.on('data', (d: Buffer) => (err += d.toString()));
        child.stdout.on('data', (d: Buffer) => {
          out += d.toString();
          if (out.includes('COMMITTED')) {
            child.kill('SIGKILL');
            resolve();
          }
        });
        child.on('exit', () => {
          if (!out.includes('COMMITTED')) reject(new Error(`processus enfant arrêté : ${err}`));
        });
      });
      await new Promise((r) => child.once('close', r));

      const h = openDatabase(path);
      const rows = h.db.select().from(customer).all();
      expect(rows.map((r) => r.name)).toEqual(['Vente R3']);
      expect(h.db.select().from(syncOutbox).all()).toHaveLength(2);
      expect(verifyAuditChain(h.db).ok).toBe(true);
      h.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
