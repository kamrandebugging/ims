import type { Message } from '@ims/contracts';
import { findOwnMemberships, type OwnMembership, type PrismaClient } from '@ims/db';

/** Roles that must use an authenticator app. Teachers use a code in a message. */
const AUTHENTICATOR_ROLES = new Set(['owner', 'admin', 'accountant']);

export type SecondStep = 'authenticator' | 'message_code';

/** The institutes where the person is staff. Parents and students use a code to log in. */
export async function staffMemberships(db: PrismaClient, userId: string): Promise<OwnMembership[]> {
  const all = await findOwnMemberships(db, userId);
  return all.filter(({ role }) => role === 'teacher' || AUTHENTICATOR_ROLES.has(role));
}

/** One account, so the strongest rule of any of its institutes applies. */
export const secondStepOf = (memberships: OwnMembership[]): SecondStep =>
  memberships.some(({ role }) => AUTHENTICATOR_ROLES.has(role)) ? 'authenticator' : 'message_code';

/** How a person is reached: the phone first, with the email address as a second way. */
export type Contact = Pick<Message, 'to' | 'fallback'>;

export function contactOf(user: { phone: string | null; email: string | null }): Contact {
  // The database allows no account without one of the two.
  if (!user.phone) return { to: { email: user.email! } };
  const to = { phone: user.phone };
  return user.email ? { to, fallback: user.email } : { to };
}

export const addressOf = ({ to }: Contact): string => ('phone' in to ? to.phone : to.email);

/** The institutes where the person is a parent or a student. */
export async function familyMemberships(
  db: PrismaClient,
  userId: string,
): Promise<OwnMembership[]> {
  const all = await findOwnMemberships(db, userId);
  return all.filter(({ role }) => role === 'parent' || role === 'student');
}
