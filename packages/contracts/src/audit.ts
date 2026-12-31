import { z } from 'zod';

const person = (type: 'user' | 'support') =>
  z.strictObject({ type: z.literal(type), userId: z.uuid() });

/** One important change, as a service hands it to the audit log. */
export const auditEntrySchema = z
  .strictObject({
    /** The institute whose record changed. */
    tenantId: z.uuid(),
    /** A member, our support team, or the worker on its own. */
    actor: z.discriminatedUnion('type', [
      person('user'),
      person('support'),
      z.strictObject({ type: z.literal('worker') }),
    ]),
    /** For example "invoice.cancel". */
    action: z.string().regex(/^[a-z_]+(\.[a-z_]+)+$/),
    /** For example "invoice". */
    recordType: z.string().min(1),
    recordId: z.uuid(),
    /** The record before the change. Leave out for a new record. */
    before: z.record(z.string(), z.unknown()).optional(),
    /** The record after the change. Leave out for a removed record. */
    after: z.record(z.string(), z.unknown()).optional(),
    reason: z.string().trim().min(1).optional(),
    requestId: z.string().min(1).optional(),
  })
  .refine((entry) => entry.actor.type !== 'support' || entry.reason !== undefined, {
    message: 'Our support team must give a reason.',
    path: ['reason'],
  });

export type AuditEntry = z.input<typeof auditEntrySchema>;
