import { addOutboxEvent, createPrismaClient, type PrismaClient, withInstitute } from '@ims/db';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { readEnv } from '../src/env.js';
import { DocumentWorker } from '../src/files/unused-files.js';
import { JobPublisher } from '../src/queue/job-publisher.js';
import { PdfPrinter } from '../src/receipts/pdf-printer.js';

const env = readEnv();
// Its own database number, so the test never touches the jobs of a running app.
const redis = new Redis(env.QUEUE_REDIS_URL, { maxRetriesPerRequest: null, db: 9 });
const queue = new Queue('documents', { connection: redis });
const publisher = new JobPublisher(redis);
const tenantId = randomUUID();
let db: PrismaClient;
let worker: DocumentWorker;

beforeAll(async () => {
  db = createPrismaClient(env.DATABASE_URL);
  await redis.flushdb();
  worker = new DocumentWorker(db, redis, env, new PdfPrinter(env));
  worker.onApplicationBootstrap();
});

afterAll(async () => {
  await worker.beforeApplicationShutdown();
  await publisher.onModuleDestroy();
  await queue.close();
  redis.disconnect();
  await db.$disconnect();
});

it('imports 500 rows once, also when two jobs run and the job comes again', async () => {
  const { jobId } = await withInstitute(db, tenantId, async (tx) => {
    await tx.tenant.create({
      data: { id: tenantId, name: 'Test institute', slug: `test-${tenantId}`, type: 'school' },
    });
    const branch = await tx.branch.create({ data: { tenantId, name: 'Main' } });
    const user = await tx.user.create({
      data: { name: 'Test Owner', email: `import-${randomUUID()}@example.test` },
    });
    const job = await tx.job.create({
      data: {
        tenantId,
        kind: 'student.import',
        branchId: branch.id,
        total: 500,
        createdBy: user.id,
      },
    });
    await tx.importRow.createMany({
      data: Array.from({ length: 500 }, (_, i) => ({
        tenantId,
        jobId: job.id,
        row: i + 2,
        status: 'waiting',
        data: {
          // The last 20 are the first 20 again.
          student: {
            name: `Child ${i % 480}`,
            dateOfBirth: '2015-01-01',
            gender: null,
            address: null,
          },
          // Two children for each parent.
          guardian: {
            name: 'Parent',
            relation: 'father',
            phone: `+92000${String(Math.floor((i % 480) / 2)).padStart(7, '0')}`,
            email: null,
          },
          batchId: null,
        },
      })),
    });
    return { jobId: job.id };
  });
  const send = async () => {
    const type = 'student.import';
    const payload = { jobId };
    const eventId = await withInstitute(db, tenantId, (tx) =>
      addOutboxEvent(tx, { queue: 'documents', type, tenantId, payload }),
    );
    await publisher.publish('documents', { eventId, type, tenantId, payload });
  };
  await Promise.all([send(), send()]);
  await vi.waitFor(async () => expect(await queue.getCompletedCount()).toBe(2), {
    timeout: 60_000,
  });
  // Nobody had to wait too long, so no job needed another try.
  expect((await queue.getCompleted()).map(({ attemptsMade }) => attemptsMade)).toEqual([1, 1]);
  await send();
  await vi.waitFor(async () => expect(await queue.getCompletedCount()).toBe(3), {
    timeout: 60_000,
  });

  const result = await withInstitute(db, tenantId, async (tx) => ({
    job: await tx.job.findFirst(),
    students: await tx.student.count(),
    guardians: await tx.guardian.count(),
    imported: await tx.importRow.count({ where: { status: 'imported' } }),
    skipped: await tx.importRow.findMany({ where: { status: 'skipped' }, orderBy: { row: 'asc' } }),
    last: await tx.student.findFirst({ orderBy: { id: 'desc' } }),
  }));
  expect(result).toMatchObject({
    job: { status: 'done', done: 500 },
    students: 480,
    guardians: 240,
    imported: 480,
    last: { studentNo: 'A-0480' },
  });
  expect(result.skipped).toHaveLength(20);
  expect(result.skipped[0]).toMatchObject({
    row: 482,
    data: null,
    problems: [{ code: 'already_here' }],
  });
}, 120_000);
