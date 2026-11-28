/**
 * UUID version 7 (RFC 9562) : 48 bits d'horodatage en millisecondes, puis de
 * l'aléa. Les identifiants sont triables par date de création, ce qui garde les
 * index SQLite compacts.
 *
 * Monotonie garantie dans un même processus : si l'horloge ne bouge pas (ou
 * recule), on incrémente un compteur de 12 bits (champ `rand_a`).
 */

export type RandomSource = (bytes: Uint8Array) => Uint8Array;

export interface UuidV7Options {
  now?: () => number;
  random?: RandomSource;
}

const defaultRandom: RandomSource = (bytes) => globalThis.crypto.getRandomValues(bytes);

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

/** Crée un générateur d'UUID v7 (horloge et aléa injectables pour les tests). */
export function createUuidV7(options: UuidV7Options = {}): () => string {
  const now = options.now ?? Date.now;
  const random = options.random ?? defaultRandom;
  let lastMs = -1;
  let seq = 0;

  return () => {
    let ms = now();
    const bytes = random(new Uint8Array(16));
    if (ms > lastMs) {
      // Nouveau milliseconde : compteur de départ aléatoire sur 11 bits
      // (laisse de la marge avant débordement)
      seq = (((bytes[6] as number) & 0x07) << 8) | (bytes[7] as number);
      lastMs = ms;
    } else {
      seq += 1;
      if (seq > 0xfff) {
        // Compteur épuisé : on avance d'une milliseconde « logique »
        lastMs += 1;
        seq = 0;
      }
      ms = lastMs;
    }

    // 48 bits d'horodatage
    bytes[0] = Math.floor(ms / 2 ** 40) & 0xff;
    bytes[1] = Math.floor(ms / 2 ** 32) & 0xff;
    bytes[2] = Math.floor(ms / 2 ** 24) & 0xff;
    bytes[3] = Math.floor(ms / 2 ** 16) & 0xff;
    bytes[4] = Math.floor(ms / 2 ** 8) & 0xff;
    bytes[5] = ms & 0xff;
    // Version 7 + 12 bits de compteur
    bytes[6] = 0x70 | ((seq >> 8) & 0x0f);
    bytes[7] = seq & 0xff;
    // Variante RFC (10xx)
    bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;

    let out = '';
    for (let i = 0; i < 16; i++) {
      if (i === 4 || i === 6 || i === 8 || i === 10) out += '-';
      out += HEX[bytes[i] as number];
    }
    return out;
  };
}

/** Générateur par défaut du processus. */
export const uuidv7 = createUuidV7();

const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isUuidV7(value: string): boolean {
  return UUID_V7_RE.test(value);
}

/** Horodatage (ms) contenu dans un UUID v7. */
export function uuidV7Timestamp(value: string): number {
  if (!isUuidV7(value)) throw new TypeError(`UUID v7 invalide : ${value}`);
  return parseInt(value.slice(0, 8) + value.slice(9, 13), 16);
}
