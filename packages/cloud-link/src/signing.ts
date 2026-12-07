/**
 * E16 (F18.2, règle 2) — signature des envois par le poste : HMAC-SHA256 du
 * corps envoyé, avec une clé dérivée du jeton secret reçu à l'activation.
 * Le jeton lui-même ne voyage plus après l'activation.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-servelly-signature';
export const STATION_HEADER = 'x-servelly-station';
export const GZIP_CONTENT_TYPE = 'application/x-servelly-gzip';

export function signingKeyOf(stationToken: string): string {
  return createHash('sha256').update(`servelly-sign\n${stationToken}`).digest('hex');
}

export function signBody(signingKey: string, body: string | Uint8Array): string {
  return createHmac('sha256', signingKey).update(body).digest('hex');
}

export function verifyBodySignature(signingKey: string, body: string | Uint8Array, signature: string): boolean {
  const expected = Buffer.from(signBody(signingKey, body), 'hex');
  const given = Buffer.from(/^[0-9a-f]{64}$/i.test(signature) ? signature : '', 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
