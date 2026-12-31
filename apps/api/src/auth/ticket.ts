import { keyedHash, sameText } from '@ims/server';
import { z } from 'zod';

/** What the password step hands to the second step. It is signed, so it cannot be changed. */
const ticketSchema = z.strictObject({
  userId: z.uuid(),
  method: z.enum(['authenticator', 'message_code']),
  /** The password of the account when it was checked, as a time. */
  passwordAt: z.number(),
  expiresAt: z.number(),
});

export type Ticket = z.infer<typeof ticketSchema>;

export const TICKET_MINUTES = 5;

export function signTicket(key: Buffer, ticket: Omit<Ticket, 'expiresAt'>): string {
  const expiresAt = Date.now() + TICKET_MINUTES * 60_000;
  const body = Buffer.from(JSON.stringify({ ...ticket, expiresAt })).toString('base64url');
  return `${body}.${keyedHash(key, body)}`;
}

/** The content of a genuine ticket that has not expired, or null. */
export function readTicket(key: Buffer, text: string): Ticket | null {
  const [body = '', signature = ''] = text.split('.');
  if (!sameText(keyedHash(key, body), signature)) return null;
  const ticket = ticketSchema.parse(JSON.parse(Buffer.from(body, 'base64url').toString()));
  return ticket.expiresAt > Date.now() ? ticket : null;
}
