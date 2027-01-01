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

/**
 * An upload link works for 10 minutes and a parent fills in the form in one go. After a day
 * a file without an application was left behind.
 */
const LATER: Record<string, JobsOptions> = {
  'file.remove_if_unused': { delay: DAY * 1000 },
  // By then the callback of most payments has come, and there is nothing left to do.
  'payment.check': { delay: 15 * MINUTE },
};

/** Messages that a person is waiting for right now. */
const URGENT = new Set(['login.code', 'password.reset']);

/**
 * In the messages queue an urgent message has no priority number, which BullMQ takes
 * before every numbered one. So a login code never waits behind a long list of notices.
 */
export function timingOf(queue: QueueName, type: string): JobsOptions {
  return queue === 'messages' && !URGENT.has(type) ? { priority: 10 } : (LATER[type] ?? {});
}

export function jobOptions(queue: QueueName): JobsOptions {
  return {
    ...RETRIES[queue],
    // A finished job is kept for a week, so the same event cannot add it again.
    removeOnComplete: { age: 7 * DAY },
    // A failed job stays until a person has seen it.
    removeOnFail: false,
  };
}
