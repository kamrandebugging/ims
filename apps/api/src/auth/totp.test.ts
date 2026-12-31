import { describe, expect, it } from 'vitest';
import {
  authenticatorUri,
  base32,
  matchTotp,
  newAuthenticatorSecret,
  stepAt,
  totpCode,
} from './totp.js';

// The key of the examples in RFC 6238, which is public.
const secret = base32(Buffer.from('12345678901234567890'));

describe('authenticator codes', () => {
  // RFC 6238 appendix B, the last 6 of its 8 digits.
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1234567890, '005924'],
    [20000000000, '353130'],
  ])('matches the standard at second %i', (second, code) => {
    expect(totpCode(secret, stepAt(second * 1000))).toBe(code);
  });

  it('accepts the codes of the step before and after, and no others', () => {
    const time = 1_000_000 * 30_000;
    const at = (offset: number) =>
      matchTotp(secret, totpCode(secret, 1_000_000 + offset), null, time);

    expect([at(-1), at(0), at(1)]).toEqual([999_999, 1_000_000, 1_000_001]);
    expect([at(-2), at(2)]).toEqual([null, null]);
  });

  it('never accepts a used step again', () => {
    const time = 1_000_000 * 30_000;
    const code = totpCode(secret, 1_000_000);

    expect(matchTotp(secret, code, 1_000_000, time)).toBeNull();
    expect(matchTotp(secret, code, 999_999, time)).toBe(1_000_000);
  });

  it('makes a new key each time and an address for the QR code', () => {
    const key = newAuthenticatorSecret();

    expect(key).toMatch(/^[A-Z2-7]{32}$/);
    expect(newAuthenticatorSecret()).not.toBe(key);
    expect(authenticatorUri(key, 'owner@demo.example')).toBe(
      `otpauth://totp/IMS:owner%40demo.example?secret=${key}&issuer=IMS`,
    );
  });
});
