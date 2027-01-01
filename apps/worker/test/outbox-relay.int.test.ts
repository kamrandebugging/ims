import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { QueueName } from '@ims/contracts';
import { addOutboxEvent, type Prisma, PrismaClient } from '@ims/db';
import { LogContext } from '@ims/server';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { type AddressInfo, connect, createServer, type Socket } from 'node:net';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { readEnv } from '../src/env.js';
import { OutboxRelay } from '../src/outbox/outbox-relay.js';
import { JobPublisher } from '../src/queue/job-publisher.js';

const queueUrl = process.env['QUEUE_REDIS_URL'];
if (!queueUrl || !process.env['DATABASE_URL']) {
  throw new Error('Start the local services first: pnpm services:up');
}

// A door in front of Redis. Closing it is what the worker sees when Redis stops.
const target = new URL(queueUrl);
const sockets = new Set<Socket>();
const door = createServer((client) => {
  const redis = connect(Number(target.port || 6379), target.hostname);
  for (const socket of [client, redis]) {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
  }
  client.pipe(redis).pipe(client);
});
let port = 0;
const openDoor = () =>
  new Promise<void>((resolve) => door.listen(port, '127.0.0.1', () => resolve()));
const closeDoor = () =>
  new Promise<void>((resolve) => {
    door.close(() => resolve());
    for (const socket of sockets) socket.destroy();
    sockets.clear();
  });

// Its own database number, so the test never touches the jobs of a running app.
const direct = new Redis(queueUrl, { maxRetriesPerRequest: null, db: 14 });
const queue = (name: QueueName) => new Queue(name, { connection: direct });
const documents = queue('documents');
const reports = queue('reports');

let app: INestApplication;
let db: PrismaClient;

beforeAll(async () => {
  await Promise.all([documents, reports].map((q) => q.obliterate({ force: true })));
  await openDoor();
  port = (door.address() as AddressInfo).port;
  const env = readEnv({
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    QUEUE_REDIS_URL: `redis://127.0.0.1:${port}/14`,
  });
  // The real worker app, so its own relay sends the events.
  const module = await Test.createTestingModule({ imports: [AppModule.register(env)] }).compile();
  app = configureApp(module.createNestApplication());
  await app.init();
  db = app.get(PrismaClient);
});

afterAll(async () => {
  await app.close();
  await Promise.all([documents, reports].map((q) => q.obliterate({ force: true })));
  await Promise.all([documents, reports].map((q) => q.close()));
  direct.disconnect();
  await closeDoor();
  // A busy computer needs more than the usual 10 seconds to stop the whole worker.
}, 30_000);

async function asInstitute<T>(
  tenantId: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return work(tx);
  });
}

/** A new institute, because every event belongs to one. */
async function institute(): Promise<string> {
  const id = randomUUID();
  await asInstitute(id, (tx) =>
    tx.tenant.create({ data: { id, name: 'Test institute', slug: `test-${id}`, type: 'school' } }),
  );
  return id;
}

const save = (tenantId: string, queueName: QueueName) =>
  asInstitute(tenantId, (tx) =>
    addOutboxEvent(tx, { queue: queueName, tenantId, type: 'test.saved', payload: {} }),
  );

const publishedAt = async (tenantId: string, id: string) =>
  (await asInstitute(tenantId, (tx) => tx.outboxEvent.findUniqueOrThrow({ where: { id } })))
    .publishedAt;

it('delivers an event saved while Redis was stopped, after Redis returns', async () => {
  const redis = app.get(Redis);
  const tenantId = await institute();
  await vi.waitFor(() => expect(redis.status).toBe('ready'));
  await closeDoor();
  await vi.waitFor(() => expect(redis.status).not.toBe('ready'));

  // The data is saved although Redis is away.
  const id = await save(tenantId, 'documents');
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  expect(await publishedAt(tenantId, id)).toBeNull();
  expect(await documents.getJob(id)).toBeUndefined();

  await openDoor();

  await vi.waitFor(async () => expect(await publishedAt(tenantId, id)).not.toBeNull(), {
    // Older events go first, and other tests may have left some in this database.
    timeout: 45_000,
    interval: 250,
  });
  const job = await documents.getJob(id);
  expect(job?.data).toEqual({ eventId: id, tenantId, type: 'test.saved', payload: {} });
}, 60_000);

it('has one effect when an event is sent twice', async () => {
  const tenantId = await institute();
  const handled: string[] = [];
  const events = new QueueEvents('reports', { connection: direct.duplicate() });
  const worker = new Worker('reports', (job) => Promise.resolve(void handled.push(job.id ?? '')), {
    connection: direct.duplicate(),
  });
  await events.waitUntilReady();
  // A second worker of the same kind runs beside the app's own.
  const second = new OutboxRelay(db, app.get(Redis), app.get(JobPublisher), app.get(LogContext));

  try {
    const id = await save(tenantId, 'reports');
    await second.sendWaiting();
    await vi.waitFor(async () => expect(await publishedAt(tenantId, id)).not.toBeNull(), {
      timeout: 10_000,
    });
    await vi.waitFor(() => expect(handled).toContain(id), { timeout: 10_000 });

    // As if a worker stopped after Redis took the job but before the event was marked.
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE ims_relay`;
      await tx.outboxEvent.updateMany({ where: { id }, data: { publishedAt: null } });
    });
    await vi.waitFor(async () => expect(await publishedAt(tenantId, id)).not.toBeNull(), {
      timeout: 10_000,
    });
    await new Promise((resolve) => setTimeout(resolve, 1_000));

    expect(handled.filter((handledId) => handledId === id)).toHaveLength(1);
  } finally {
    await worker.close();
    await events.close();
  }
}, 30_000);
