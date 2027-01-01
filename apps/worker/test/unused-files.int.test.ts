import { addOutboxEvent, createPrismaClient, type PrismaClient, withInstitute } from '@ims/db';
import { fileKey, Storage } from '@ims/server';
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
const redis = new Redis(env.QUEUE_REDIS_URL, { maxRetriesPerRequest: null, db: 10 });
const queue = new Queue('documents', { connection: redis });
const publisher = new JobPublisher(redis);
const storage = new Storage(env);
const tenantId = randomUUID();
let db: PrismaClient;
let worker: DocumentWorker;

beforeAll(async () => {
  db = createPrismaClient(env.DATABASE_URL);
  await redis.flushdb();
  worker = new DocumentWorker(db, redis, env, new PdfPrinter(env));
  worker.onApplicationBootstrap();
  await withInstitute(db, tenantId, (tx) =>
    tx.tenant.create({
      data: { id: tenantId, name: 'Test institute', slug: `test-${tenantId}`, type: 'school' },
    }),
  );
});

afterAll(async () => {
  await worker.beforeApplicationShutdown();
  await publisher.onModuleDestroy();
  await queue.close();
  redis.disconnect();
  await db.$disconnect();
});

it('removes a left document from storage after a day, and keeps a used one', async () => {
  const add = (status: 'ready' | 'linked') =>
    withInstitute(db, tenantId, async (tx) => {
      const { id } = await tx.file.create({
        data: {
          tenantId,
          purpose: 'application_document',
          contentType: 'application/pdf',
          sizeBytes: 5,
          status,
        },
      });
      const type = 'file.remove_if_unused';
      const payload = { fileId: id };
      const eventId = await addOutboxEvent(tx, { queue: 'documents', type, tenantId, payload });
      return { id, job: { eventId, type, tenantId, payload } };
    });
  const [left, used] = [await add('ready'), await add('linked')];
  for (const { id, job } of [left, used]) {
    await storage.write(fileKey(tenantId, id), Buffer.from('%PDF-'), 'application/pdf');
    await publisher.publish('documents', job);
  }
  const waiting = await queue.getDelayed();
  expect(waiting.map(({ opts }) => opts.delay)).toEqual([86_400_000, 86_400_000]);

  // A day later.
  for (const job of waiting) await job.promote();
  await vi.waitFor(async () => expect(await queue.getCompletedCount()).toBe(2), {
    timeout: 15_000,
  });
  expect(await storage.read(fileKey(tenantId, left.id), 10)).toBeNull();
  expect(await storage.read(fileKey(tenantId, used.id), 10)).not.toBeNull();
  const files = await withInstitute(db, tenantId, (tx) =>
    tx.file.findMany({ orderBy: { id: 'asc' } }),
  );
  expect(files.map(({ status }) => status)).toEqual(['removed', 'linked']);
  await storage.remove(fileKey(tenantId, used.id));
});
