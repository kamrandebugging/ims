import { randomBytes } from 'node:crypto';
import { dictionary } from '@zxcvbn-ts/language-common';
import { AppError } from '@ims/server';
import { hash, verify } from 'argon2';

/** Argon2id with the values of the login design: 19 MiB, 2 rounds, 1 thread. */
const ARGON = { type: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

/** Enough because every staff login also needs a second step. */
export const MIN_LENGTH = 8;

/** Widely used and leaked passwords, plus the obvious ones of this product and country. */
const COMMON = new Set([
  ...dictionary['passwords-common'],
  'pakistan123',
  'pakistan1234',
  'academy123',
  'school123',
  'college123',
  'teacher123',
  'admin1234',
]);

/** The same text typed on two devices can be encoded differently, for example in Urdu. */
const normalise = (password: string) => password.normalize('NFC');

/** Why a new password is refused, or null. There are no rules about kinds of characters. */
export function passwordProblem(password: string): string | null {
  const text = normalise(password);
  if ([...text].length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`;
  if (COMMON.has(text.toLowerCase())) return 'This password is too common. Choose another one.';
  return null;
}

/** Refuses a new password that is too short or too common. */
export function requireGoodPassword(password: string): void {
  const problem = passwordProblem(password);
  if (!problem) return;
  throw new AppError({
    status: 422,
    code: 'WEAK_PASSWORD',
    title: 'Password not accepted',
    detail: problem,
  });
}

export const hashPassword = (password: string): Promise<string> => hash(normalise(password), ARGON);

/** Used when there is no account, so the answer takes as long as for a wrong password. */
const dummy = hashPassword(randomBytes(32).toString('hex'));

export async function checkPassword(
  stored: string | null | undefined,
  password: string,
): Promise<boolean> {
  const matches = await verify(stored ?? (await dummy), normalise(password));
  return matches && Boolean(stored);
}
