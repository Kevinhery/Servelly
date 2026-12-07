/**
 * Coupon d'activation (F17.9, règle 3 validée par Nygma) : signé par la clé
 * privée de Servelly (gardée par le fournisseur seul), vérifié par l'appli
 * SANS Internet avec la clé publique embarquée.
 *
 * Format binaire compact (30 octets) + signature Ed25519 (64 octets),
 * encodé en base64url derrière le préfixe « SVL1- » (≈ 130 caractères,
 * à coller depuis un SMS ou WhatsApp) :
 *
 *   [0]      version (1)
 *   [1..8]   identifiant du coupon (8 octets aléatoires)
 *   [9..24]  établissement en ligne (UUID, 16 octets)
 *   [25]     modules (bits : 1 = Table, 2 = Bar, 4 = Stay)
 *   [26..27] dernier jour couvert (jours depuis le 2020-01-01)
 *   [28..29] jour d'émission (jours depuis le 2020-01-01)
 */
import { createPrivateKey, createPublicKey, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import { COUPON_PREFIX, LICENSED_MODULES, type LicensedModule } from '@restokasa/shared';

/**
 * Clé publique des coupons Servelly (Ed25519, format JWK « x »). La clé
 * privée correspondante n'est PAS dans le dépôt (voir ARCHITECTURE §8).
 */
export const COUPON_PUBLIC_KEY = 'CfiaZYDHnq2le3jGxHdYR2ClqrGQatxzho9PHK_22LQ';

const VERSION = 1;
const PAYLOAD_LENGTH = 30;
const SIGNATURE_LENGTH = 64;
const EPOCH = Date.UTC(2020, 0, 1);
const DAY_MS = 86_400_000;

export interface CouponPayload {
  /** 16 caractères hexadécimaux */
  couponId: string;
  establishmentId: string;
  modules: LicensedModule[];
  /** AAAA-MM-JJ, inclus */
  expiresOn: string;
  issuedOn: string;
}

export type CouponError = 'COUPON_MALFORMED' | 'COUPON_BAD_SIGNATURE';

function toDay(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number) as [number, number, number];
  const n = Math.round((Date.UTC(y, m - 1, d) - EPOCH) / DAY_MS);
  if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new Error(`Date hors plage : ${iso}`);
  return n;
}

function fromDay(n: number): string {
  return new Date(EPOCH + n * DAY_MS).toISOString().slice(0, 10);
}

function uuidToBytes(uuid: string): Buffer {
  const hex = uuid.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error(`UUID invalide : ${uuid}`);
  return Buffer.from(hex, 'hex');
}

function bytesToUuid(b: Buffer): string {
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function encodePayload(p: CouponPayload): Buffer {
  const buf = Buffer.alloc(PAYLOAD_LENGTH);
  buf[0] = VERSION;
  Buffer.from(p.couponId, 'hex').copy(buf, 1, 0, 8);
  uuidToBytes(p.establishmentId).copy(buf, 9);
  buf[25] = p.modules.reduce((mask, m) => mask | (1 << LICENSED_MODULES.indexOf(m)), 0);
  buf.writeUInt16BE(toDay(p.expiresOn), 26);
  buf.writeUInt16BE(toDay(p.issuedOn), 28);
  return buf;
}

function decodePayload(buf: Buffer): CouponPayload {
  const mask = buf[25] ?? 0;
  return {
    couponId: buf.subarray(1, 9).toString('hex'),
    establishmentId: bytesToUuid(buf.subarray(9, 25)),
    modules: LICENSED_MODULES.filter((_, i) => (mask & (1 << i)) !== 0),
    expiresOn: fromDay(buf.readUInt16BE(26)),
    issuedOn: fromDay(buf.readUInt16BE(28)),
  };
}

export function newCouponId(): string {
  return randomBytes(8).toString('hex');
}

/** Signe un coupon (outil d'émission du fournisseur uniquement) */
export function signCoupon(p: CouponPayload, privateKeyPem: string | KeyObject): string {
  const key = typeof privateKeyPem === 'string' ? createPrivateKey(privateKeyPem) : privateKeyPem;
  const payload = encodePayload(p);
  const signature = sign(null, payload, key);
  return COUPON_PREFIX + Buffer.concat([payload, signature]).toString('base64url');
}

export function publicKeyFromJwkX(x: string): KeyObject {
  return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
}

/**
 * Vérifie un coupon sans Internet. Les espaces et retours à la ligne ajoutés
 * par un SMS ou WhatsApp sont ignorés.
 */
export function verifyCoupon(
  code: string,
  publicKey: string = COUPON_PUBLIC_KEY,
): { ok: true; payload: CouponPayload } | { ok: false; error: CouponError } {
  const clean = code.replace(/\s+/g, '');
  if (!clean.toUpperCase().startsWith(COUPON_PREFIX)) return { ok: false, error: 'COUPON_MALFORMED' };
  const body = clean.slice(COUPON_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(body)) return { ok: false, error: 'COUPON_MALFORMED' };
  const raw = Buffer.from(body, 'base64url');
  if (raw.length !== PAYLOAD_LENGTH + SIGNATURE_LENGTH || raw[0] !== VERSION) {
    return { ok: false, error: 'COUPON_MALFORMED' };
  }
  const payload = raw.subarray(0, PAYLOAD_LENGTH);
  const signature = raw.subarray(PAYLOAD_LENGTH);
  const valid = (() => {
    try {
      return verify(null, payload, publicKeyFromJwkX(publicKey), signature);
    } catch {
      return false;
    }
  })();
  if (!valid) return { ok: false, error: 'COUPON_BAD_SIGNATURE' };
  return { ok: true, payload: decodePayload(payload) };
}

/** Forme canonique d'un code (sans espaces), pour l'enregistrer */
export function normalizeCouponCode(code: string): string {
  const clean = code.replace(/\s+/g, '');
  return COUPON_PREFIX + clean.slice(COUPON_PREFIX.length);
}
