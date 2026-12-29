import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';

const queueUrl = process.env['QUEUE_REDIS_URL'];
const cacheUrl = process.env['CACHE_REDIS_URL'];
if (!queueUrl || !cacheUrl) throw new Error('Start the local services first: pnpm services:up');

const queueRedis = new Redis(queueUrl, { maxRetriesPerRequest: null });
const cacheRedis = new Redis(cacheUrl);
afterAll(() => {
  queueRedis.disconnect();
  cacheRedis.disconnect();
});

const setting = async (redis: Redis, name: string) => (await redis.config('GET', name))[1];

describe('redis-queue', () => {
  it('never evicts jobs and saves them to disk', async () => {
    expect(await setting(queueRedis, 'maxmemory-policy')).toBe('noeviction');
    expect(await setting(queueRedis, 'appendonly')).toBe('yes');
  });

  it('accepts a job', async () => {
    const queue = new Queue(`test-${randomUUID()}`, { connection: queueRedis });
    try {
      await queue.add('check', { tenantId: 'fake' });
      expect(await queue.getWaitingCount()).toBe(1);
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
    }
  });
});

describe('redis-cache', () => {
  it('has a memory limit and drops old entries when it is full', async () => {
    expect(await setting(cacheRedis, 'maxmemory-policy')).toBe('allkeys-lru');
    expect(Number(await setting(cacheRedis, 'maxmemory'))).toBeGreaterThan(0);
  });

  it('is a different server from redis-queue', async () => {
    const key = `test:${randomUUID()}`;
    await cacheRedis.set(key, '1', 'EX', 10);
    expect(await queueRedis.exists(key)).toBe(0);
  });
});
