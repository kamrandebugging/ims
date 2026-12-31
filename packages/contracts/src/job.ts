import { z } from 'zod';

/** The background queues. See the system architecture. */
export const QUEUE_NAMES = [
  'messages',
  'payments',
  'documents',
  'reports',
  'scheduling',
  'scheduled',
] as const;

export type QueueName = (typeof QUEUE_NAMES)[number];

/** What every background job carries. */
export const jobSchema = z.strictObject({
  /** The event that caused the job. Publishing the same event twice adds one job. */
  eventId: z.uuid(),
  /** The institute. A job never runs without one. */
  tenantId: z.uuid(),
  /** The request that caused it, so its logs can be followed. */
  requestId: z.string().min(1).optional(),
  /** What happened, for example "payment.verified". */
  type: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
});

export type JobData = z.infer<typeof jobSchema>;

/** An event to save beside a business change. The worker turns it into one job. */
export const newEventSchema = jobSchema.omit({ eventId: true }).extend({
  queue: z.enum(QUEUE_NAMES),
});

export type NewEvent = z.infer<typeof newEventSchema>;
