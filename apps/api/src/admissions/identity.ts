import { keyedHash, seal } from '@ims/server';

/** How a B-Form or CNIC number is stored: encrypted, comparable and with 4 digits to show. */
export function storedIdentity(key: Buffer, text: string | undefined) {
  if (text === undefined) return {};
  const digits = text.replaceAll('-', '');
  return {
    identitySealed: seal(key, digits),
    // Keyed, because there are few enough numbers to try them all against a plain hash.
    identityHash: keyedHash(key, digits),
    identityLast4: digits.slice(-4),
  };
}
