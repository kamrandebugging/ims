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

export const contactOf = (user: { phone: string | null; email: string | null }): Message['to'] =>
  // The database allows no account without one of the two.
  user.phone ? { phone: user.phone } : { email: user.email! };

export const addressOf = (to: Message['to']): string => ('phone' in to ? to.phone : to.email);
