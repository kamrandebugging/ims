import type { Message } from '@ims/contracts';
import { createPrismaClient, type PrismaClient } from '@ims/db';
import { deriveKey, seal } from '@ims/server';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { readEnv } from '../src/env.js';
import { MOCK_LIST } from '../src/messages/message-provider.js';
import { MessageWorker } from '../src/messages/message.worker.js';

const env = readEnv({ ...process.env, MESSAGE_PROVIDER: 'mock' });
// Its own database number, so the test never touches the jobs of a running app.
const redis = new Redis(env.QUEUE_REDIS_URL, { maxRetriesPerRequest: null, db: 14 });
const queue = new Queue('messages', { connection: redis });
let db: PrismaClient;
let worker: MessageWorker;

beforeAll(async () => {
  db = createPrismaClient(env.DATABASE_URL);
  await redis.flushdb();
  worker = new MessageWorker(db, redis, env);
  worker.onApplicationBootstrap();
});

afterAll(async () => {
  await worker.beforeApplicationShutdown();
  await queue.close();
  redis.disconnect();
  await db.$disconnect();
});

it('delivers a queued message once', async () => {
  const message: Message = {
    to: { phone: '+920000001234' },
    template: 'login_code',
    values: { code: '123456' },
  };
  const data = {
    eventId: randomUUID(),
    tenantId: randomUUID(),
    type: 'login.code',
    payload: { sealed: seal(deriveKey(env.MESSAGE_SECRET, 'message'), JSON.stringify(message)) },
  };

  // The second job stands for a job that runs again.
  await queue.add(data.type, data, { jobId: data.eventId });
  await queue.add(data.type, data, { jobId: `${data.eventId}-again` });

  await vi.waitFor(async () => expect(await queue.getCompletedCount()).toBe(2), {
    timeout: 15_000,
  });
  expect((await redis.lrange(MOCK_LIST, 0, -1)).map((text) => JSON.parse(text) as Message)).toEqual(
    [message],
  );
});
