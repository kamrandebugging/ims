import { createHmac, randomBytes } from 'node:crypto';
import { sameText } from '@ims/server';

/**
 * Codes of an authenticator app (RFC 6238): 6 digits from a shared key, new every 30
 * seconds. These are the values every common app expects.
 */
const STEP_SECONDS = 30;
const DIGITS = 6;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(data: Buffer): string {
  let bits = 0;
  let value = 0;
  let text = '';
  for (const byte of data) {
    value = ((value << 8) | byte) & 0xfff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += ALPHABET[(value >>> bits) & 31];
    }
  }
  return bits > 0 ? text + ALPHABET[(value << (5 - bits)) & 31] : text;
}

function fromBase32(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const letter of text) {
    value = ((value << 5) | ALPHABET.indexOf(letter)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

export const newAuthenticatorSecret = (): string => base32(randomBytes(20));

/** The address the web app draws as a QR code. */
export const authenticatorUri = (secret: string, account: string): string =>
  `otpauth://totp/IMS:${encodeURIComponent(account)}?secret=${secret}&issuer=IMS`;

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = mac.readUInt8(mac.length - 1) & 0x0f;
  const number = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS;
  return number.toString().padStart(DIGITS, '0');
}

export const stepAt = (time: number): number => Math.floor(time / 1000 / STEP_SECONDS);

/**
 * The time step a code belongs to, or null. One step before and after is allowed for a
 * phone whose clock is a little wrong. A step that was already used is never accepted.
 */
export function matchTotp(
  secret: string,
  code: string,
  lastUsedStep: number | null,
  time = Date.now(),
): number | null {
  const now = stepAt(time);
  for (const step of [now, now - 1, now + 1]) {
    if (step > (lastUsedStep ?? -1) && sameText(totpCode(secret, step), code)) return step;
  }
  return null;
}
