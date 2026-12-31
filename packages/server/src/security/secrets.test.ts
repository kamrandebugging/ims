import { describe, expect, it } from 'vitest';
import {
  deriveKey,
  isUsableSecret,
  keyedHash,
  open,
  randomToken,
  sameText,
  seal,
  sha256,
} from './secrets.js';

const secret = 'test-secret-with-at-least-32-characters';

describe('secrets', () => {
  const key = deriveKey(secret, 'test');

  it('opens what it sealed, and seals the same text differently each time', () => {
    const sealed = seal(key, 'کوڈ 123456');

    expect(open(key, sealed)).toBe('کوڈ 123456');
    expect(sealed).not.toContain('123456');
    expect(seal(key, 'کوڈ 123456')).not.toBe(sealed);
  });

  it('refuses a changed value and the key of another purpose', () => {
    const sealed = seal(key, 'value');
    const changed = `${sealed.slice(0, -2)}${sealed.endsWith('AA') ? 'BB' : 'AA'}`;

    expect(() => open(key, changed)).toThrow();
    expect(() => open(deriveKey(secret, 'other'), sealed)).toThrow();
    expect(() => open(key, 'short')).toThrow();
  });

  it('makes hashes and random values', () => {
    expect(keyedHash(key, '123456')).not.toBe(keyedHash(deriveKey(secret, 'other'), '123456'));
    expect(sha256('a')).toHaveLength(64);
    expect(randomToken()).not.toBe(randomToken());
    expect(sameText('abc', 'abc')).toBe(true);
    expect(sameText('abc', 'abd')).toBe(false);
    expect(sameText('abc', 'ab')).toBe(false);
  });

  it('refuses a short secret, and an example secret in production', () => {
    const example = 'local_only_secret_of_the_example_file_000';

    expect(isUsableSecret('short', 'development')).toBe(false);
    expect(isUsableSecret(example, 'development')).toBe(true);
    expect(isUsableSecret(example, 'production')).toBe(false);
    expect(isUsableSecret(secret, 'production')).toBe(true);
  });
});
