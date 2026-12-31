import { describe, expect, it } from 'vitest';
import { readIdentifier } from './identifier.js';
import { checkPassword, hashPassword, passwordProblem } from './password.js';

// All made up.
const URDU = 'میرا خفیہ جملہ بہت لمبا ہے';
const LONG = 'a long passphrase with spaces that goes well past sixty four characters in total';

describe('passwords', () => {
  it.each(['corridor-lamp-72', URDU, LONG, 'xkqzvbnm'])('accepts %s', (password) => {
    expect(passwordProblem(password)).toBeNull();
  });

  it.each(['short1!', 'password', 'PASSWORD123', '12345678', 'pakistan123', 'اردو'])(
    'refuses %s',
    (password) => {
      expect(passwordProblem(password)).not.toBeNull();
    },
  );

  it('stores only an Argon2id hash with the designed cost', async () => {
    const stored = await hashPassword(LONG);

    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(stored).not.toContain('passphrase');
    await expect(checkPassword(stored, LONG)).resolves.toBe(true);
    await expect(checkPassword(stored, `${LONG} `)).resolves.toBe(false);
  });

  it('matches Urdu typed in either encoding', async () => {
    const stored = await hashPassword('آمین-خفیہ-جملہ'.normalize('NFD'));

    await expect(checkPassword(stored, 'آمین-خفیہ-جملہ'.normalize('NFC'))).resolves.toBe(true);
  });

  it.each([null, undefined])('never matches an account without a password (%s)', async (stored) => {
    await expect(checkPassword(stored, 'anything at all')).resolves.toBe(false);
  });
});

describe('the typed account', () => {
  it.each(['+920000001234', '00920000001234', '920000001234', '0 0000 001234', '0000-000-1234'])(
    'reads %s as one phone number',
    (text) => {
      expect(readIdentifier(text)).toEqual({ phone: '+920000001234' });
    },
  );

  it('reads an email address in lower case', () => {
    expect(readIdentifier(' Owner@Demo.Example ')).toEqual({ email: 'owner@demo.example' });
  });
});
