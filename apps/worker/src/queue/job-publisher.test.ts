import { QUEUE_NAMES } from '@ims/contracts';
import type { Redis } from 'ioredis';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JobPublisher } from './job-publisher.js';
import { jobOptions } from './queue-rules.js';

const add = vi.fn();
const close = vi.fn();
const created: string[] = [];

vi.mock('bullmq', () => ({
  Queue: class {
    add = add;
    close = close;
    constructor(name: string) {
      created.push(name);
    }
  },
}));

const job = {
  eventId: '0190b0f4-7c3a-7e51-9a1f-2b3c4d5e6f70',
  tenantId: '0190b0f4-7c3a-7e51-9a1f-2b3c4d5e6f71',
  type: 'student.absent',
  payload: { studentId: '1' },
};

describe('job publisher', () => {
  const publisher = new JobPublisher({} as Redis);

  beforeEach(() => {
    add.mockClear();
  });

  it('puts a message somebody waits for before all others', async () => {
    await publisher.publish('messages', { ...job, type: 'login.code' });

    // No priority number: BullMQ takes these first.
    expect(add).toHaveBeenLastCalledWith('login.code', expect.anything(), { jobId: job.eventId });
  });

  it('uses the event as the job number, so one event makes one job', async () => {
    await publisher.publish('messages', job);
    await publisher.publish('messages', job);

    expect(add).toHaveBeenLastCalledWith('student.absent', job, {
      jobId: job.eventId,
      priority: 10,
    });
    expect(created).toEqual(['messages']);
  });

  it('refuses a job with no institute', async () => {
    const { tenantId, ...without } = job;
    expect(tenantId).toBeDefined();
    await expect(publisher.publish('messages', without as typeof job)).rejects.toThrow(/tenantId/);
    expect(add).not.toHaveBeenCalled();
  });

  it('closes its queues', async () => {
    await publisher.onModuleDestroy();
    expect(close).toHaveBeenCalled();
  });
});

describe('retry rules', () => {
  const attempts = { messages: 5, payments: 97, documents: 3, reports: 2, scheduling: 2 };

  it.each(Object.entries(attempts))('tries a %s job %i times', (name, times) => {
    expect(jobOptions(name as keyof typeof attempts).attempts).toBe(times);
  });

  it('checks a payment again for 24 hours', () => {
    const { attempts: tries, backoff } = jobOptions('payments');
    expect(((tries ?? 0) - 1) * (backoff as { delay: number }).delay).toBe(24 * 60 * 60 * 1000);
  });

  it('keeps failed jobs of every queue', () => {
    for (const name of QUEUE_NAMES) expect(jobOptions(name).removeOnFail).toBe(false);
  });
});
