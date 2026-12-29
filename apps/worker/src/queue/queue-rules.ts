import type { QueueName } from '@ims/contracts';
import type { JobsOptions } from 'bullmq';

const MINUTE = 60_000;
const DAY = 24 * 60 * 60;

const growing = (attempts: number, delay: number): JobsOptions => ({
  attempts,
  backoff: { type: 'exponential', delay },
});

/** The retry rule of each queue, from the system architecture. */
const RETRIES: Record<QueueName, JobsOptions> = {
  messages: growing(5, MINUTE / 2),
  // Checked again every 15 minutes for 24 hours.
  payments: { attempts: 97, backoff: { type: 'fixed', delay: 15 * MINUTE } },
  documents: growing(3, MINUTE / 2),
  reports: growing(2, MINUTE),
  // One retry, then it is shown to the admin.
  scheduling: growing(2, MINUTE),
  // Its jobs must give the same result when they run again.
  scheduled: growing(3, MINUTE),
};

export function jobOptions(queue: QueueName): JobsOptions {
  return {
    ...RETRIES[queue],
    // A finished job is kept for a week, so the same event cannot add it again.
    removeOnComplete: { age: 7 * DAY },
    // A failed job stays until a person has seen it.
    removeOnFail: false,
  };
}
