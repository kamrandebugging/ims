import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, expect, it, vi } from 'vitest';
import { JobPublisher } from '../src/queue/job-publisher.js';

const url = process.env['QUEUE_REDIS_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

// Its own database number, so the test never touches the jobs of a running app.
const redis = new Redis(url, { maxRetriesPerRequest: null, db: 10 });
const queue = new Queue('messages', { connection: redis });
const publisher = new JobPublisher(redis);

afterAll(async () => {
  await publisher.onModuleDestroy();
  await queue.close();
  redis.disconnect();
});

it('takes a login code before the notices that were queued first', async () => {
  await queue.obliterate({ force: true });
  const publish = (type: string) =>
    publisher.publish('messages', {
      eventId: randomUUID(),
      tenantId: randomUUID(),
      type,
      payload: {},
    });
  await publish('student.absent');
  await publish('fee.reminder');
  await publish('login.code');

  const taken: string[] = [];
  const worker = new Worker('messages', (job) => Promise.resolve(void taken.push(job.name)), {
    connection: redis.duplicate(),
  });
  await vi.waitFor(() => expect(taken).toHaveLength(3), { timeout: 15_000 });
  await worker.close();

  expect(taken).toEqual(['login.code', 'student.absent', 'fee.reminder']);
});
