import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { newCouponId, signCoupon, verifyCoupon, type CouponPayload } from './coupon';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ format: 'jwk' }).x as string;

const payload: CouponPayload = {
  couponId: newCouponId(),
  establishmentId: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  modules: ['table', 'bar'],
  expiresOn: '2027-01-31',
  issuedOn: '2026-12-07',
};

describe('F17.9 coupon signé, vérifié sans Internet', () => {
  it('aller-retour : établissement, modules et date de fin retrouvés', () => {
    const code = signCoupon(payload, privateKey);
    expect(code.startsWith('SVL1-')).toBe(true);
    expect(code.length).toBeLessThan(140);
    expect(verifyCoupon(code, pub)).toEqual({ ok: true, payload });
  });

  it('espaces et retours à la ligne d’un SMS ignorés', () => {
    const code = signCoupon(payload, privateKey);
    const pasted = `  ${code.slice(0, 40)}\n${code.slice(40, 90)} ${code.slice(90)} `;
    expect(verifyCoupon(pasted, pub).ok).toBe(true);
  });

  it('coupon falsifié (un caractère changé) refusé', () => {
    const code = signCoupon(payload, privateKey);
    const i = 20;
    const tampered = code.slice(0, i) + (code[i] === 'A' ? 'B' : 'A') + code.slice(i + 1);
    expect(verifyCoupon(tampered, pub)).toEqual({ ok: false, error: 'COUPON_BAD_SIGNATURE' });
  });

  it('coupon signé par une autre clé refusé', () => {
    const other = generateKeyPairSync('ed25519').privateKey;
    expect(verifyCoupon(signCoupon(payload, other), pub)).toEqual({
      ok: false,
      error: 'COUPON_BAD_SIGNATURE',
    });
  });

  it('texte quelconque refusé', () => {
    expect(verifyCoupon('bonjour', pub)).toEqual({ ok: false, error: 'COUPON_MALFORMED' });
    expect(verifyCoupon('SVL1-abc', pub)).toEqual({ ok: false, error: 'COUPON_MALFORMED' });
  });
});
