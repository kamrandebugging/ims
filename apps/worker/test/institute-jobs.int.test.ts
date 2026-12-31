import { createPrismaClient, type PrismaClient, withInstitute } from '@ims/db';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { instituteProcessor } from '../src/queue/institute-processor.js';

const queueUrl = process.env['QUEUE_REDIS_URL'];
const databaseUrl = process.env['DATABASE_URL'];
if (!queueUrl || !databaseUrl) throw new Error('Start the local services first: pnpm services:up');

// Fixed, so running the test again adds no rows.
const institutes = ['01900000-0000-7000-8000-900000000001', '01900000-0000-7000-8000-900000000002'];

// Its own database number, so the test never touches the jobs of a running app.
const connection = new Redis(queueUrl, { maxRetriesPerRequest: null, db: 13 });
const queue = new Queue('reports', { connection });
const events = new QueueEvents('reports', { connection: connection.duplicate() });
const seen = new Map<string, string[]>();
let db: PrismaClient;
let worker: Worker;

beforeAll(async () => {
  db = createPrismaClient(databaseUrl);
  for (const [index, id] of institutes.entries()) {
    await withInstitute(db, id, async (tx) => {
      await tx.tenant.createMany({
        data: [{ id, name: 'Job test institute', slug: `job-test-${index}`, type: 'college' }],
        skipDuplicates: true,
      });
      await tx.branch.createMany({
        data: [{ id: id.replace('-9', '-8'), tenantId: id, name: 'Main branch' }],
        skipDuplicates: true,
      });
    });
  }
  await queue.obliterate({ force: true });
  await events.waitUntilReady();
  worker = new Worker(
    'reports',
    instituteProcessor(db, async (job) => {
      const branches = await job.run((tx) => tx.branch.findMany({ select: { tenantId: true } }));
      seen.set(
        job.data.eventId,
        branches.map((branch) => branch.tenantId),
      );
    }),
    { connection: connection.duplicate(), concurrency: 2 },
  );
});

afterAll(async () => {
  await worker.close();
  await events.close();
  await queue.close();
  connection.disconnect();
  await db.$disconnect();
});

const add = (data: Record<string, unknown>) => queue.add('test', data, { attempts: 3 });
const job = (tenantId?: string) => ({ eventId: randomUUID(), tenantId, type: 'test', payload: {} });

it('runs each job as its own institute', async () => {
  const jobs = Array.from({ length: 10 }, (_, i) => job(institutes[i % 2]));
  const added = await Promise.all(jobs.map(add));
  await Promise.all(added.map((one) => one.waitUntilFinished(events, 10_000)));

  expect(jobs.map((one) => seen.get(one.eventId))).toEqual(jobs.map((one) => [one.tenantId]));
});

it('rejects a job without an institute, and does not try it again', async () => {
  const data = job();
  const added = await add(data);

  await expect(added.waitUntilFinished(events, 10_000)).rejects.toThrow(/no valid institute/);
  expect(seen.has(data.eventId)).toBe(false);
  expect((await queue.getJob(added.id!))?.attemptsMade).toBe(1);
});
