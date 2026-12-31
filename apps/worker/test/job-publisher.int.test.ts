import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { JobPublisher } from '../src/queue/job-publisher.js';

const url = process.env['QUEUE_REDIS_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

// Its own database number, so the test never touches the jobs of a running app.
const redis = new Redis(url, { maxRetriesPerRequest: null, db: 15 });
const publisher = new JobPublisher(redis);
const queue = new Queue('messages', { connection: redis });

beforeAll(() => queue.obliterate({ force: true }));

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await publisher.onModuleDestroy();
  redis.disconnect();
});

it('adds one job when the same event is published twice', async () => {
  const job = { eventId: randomUUID(), tenantId: randomUUID(), type: 'test', payload: {} };

  await publisher.publish('messages', job);
  await publisher.publish('messages', job);

  // Also counts a job that waits with a priority number.
  expect(await queue.count()).toBe(1);
  const stored = await queue.getJob(job.eventId);
  expect(stored?.data).toEqual(job);
  expect(stored?.opts.attempts).toBe(5);
});
