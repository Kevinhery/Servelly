/**
 * E12 (règle 2) — code de secours du poste, gardé sous la protection de
 * Windows (DPAPI via `safeStorage` d'Electron). La clé de la base et des
 * sauvegardes en est tirée. Un fichier « à noter » signale que le gérant ne
 * l'a pas encore vu : l'écran le lui montre une seule fois.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { recoveryCodeFromBytes } from '@restokasa/core';

export interface SecretBox {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(data: Buffer): string;
}

const SECRET_FILE = 'servelly.secret';
const PENDING_FILE = 'recovery-code.pending';

export interface RecoveryStore {
  /** Code du poste (null : protection de Windows indisponible, base non chiffrée) */
  code: string | null;
  pending(): string | null;
  acknowledge(): void;
  /** Après une restauration depuis un autre PC : le code retapé devient celui du poste */
  replace(code: string): void;
}

export function openRecoveryStore(dir: string, box: SecretBox): RecoveryStore {
  mkdirSync(dir, { recursive: true });
  const secretPath = join(dir, SECRET_FILE);
  const pendingPath = join(dir, PENDING_FILE);
  if (!box.isEncryptionAvailable()) {
    return {
      code: null,
      pending: () => null,
      acknowledge: () => undefined,
      replace: () => undefined,
    };
  }
  const save = (code: string) => writeFileSync(secretPath, box.encryptString(code));
  let code: string;
  if (existsSync(secretPath)) {
    code = box.decryptString(readFileSync(secretPath));
  } else {
    code = recoveryCodeFromBytes(randomBytes(20));
    save(code);
    writeFileSync(pendingPath, '');
  }
  const store: RecoveryStore = {
    code,
    pending: () => (existsSync(pendingPath) ? store.code : null),
    acknowledge: () => rmSync(pendingPath, { force: true }),
    replace: (next) => {
      save(next);
      store.code = next;
      rmSync(pendingPath, { force: true });
    },
  };
  return store;
}
