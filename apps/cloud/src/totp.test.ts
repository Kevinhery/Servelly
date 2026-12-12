import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, totpCode, totpStep, verifyTotp } from './totp';

describe('Sécurité, lot 2 bis — code à 6 chiffres (RFC 6238)', () => {
  // Secret de l'annexe B de la RFC 6238 (« 12345678901234567890 »)
  const secret = base32Encode(Buffer.from('12345678901234567890'));

  it('donne les codes de référence de la RFC', () => {
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
    expect(totpCode(secret, totpStep(new Date(59_000)))).toBe('287082');
    expect(totpCode(secret, totpStep(new Date(1_111_111_109_000)))).toBe('081804');
    expect(totpCode(secret, totpStep(new Date(1_234_567_890_000)))).toBe('005924');
  });

  it('accepte ±30 s, refuse un code déjà utilisé ou mal formé', () => {
    const at = new Date(1_234_567_890_000);
    const code = totpCode(secret, totpStep(at));
    const step = verifyTotp(secret, code, new Date(at.getTime() + 25_000), null);
    expect(step).toBe(totpStep(at));
    expect(verifyTotp(secret, code, at, step)).toBeNull();
    expect(verifyTotp(secret, '12345', at, null)).toBeNull();
    expect(verifyTotp(secret, code, new Date(at.getTime() + 120_000), null)).toBeNull();
  });
});
