import { jobSchema } from '@ims/contracts';
import type { PrismaClient } from '@ims/db';
import type { LogContext } from '@ims/server';
import type { Redis } from 'ioredis';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobPublisher } from '../queue/job-publisher.js';
import { BATCH_SIZE, OutboxRelay } from './outbox-relay.js';

const waiting = (id: string, requestId: string | null = null) => ({
  id,
  tenantId: 'institute',
  queue: 'messages',
  type: 'student.absent',
  payload: {},
  requestId,
});

/** The error the publisher gives for an event that can never be a job. */
const invalid = () => jobSchema.safeParse({}).error;

let tx: {
  $executeRaw: ReturnType<typeof vi.fn>;
  $queryRaw: ReturnType<typeof vi.fn>;
  outboxEvent: { updateMany: ReturnType<typeof vi.fn> };
};
let db: { $transaction: ReturnType<typeof vi.fn> };
let redis: { status: string };
let publish: ReturnType<typeof vi.fn>;
let run: ReturnType<typeof vi.fn>;
let relay: OutboxRelay;

beforeEach(() => {
  tx = {
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn().mockResolvedValue([]),
    outboxEvent: { updateMany: vi.fn() },
  };
  db = { $transaction: vi.fn((work: (client: unknown) => unknown) => work(tx)) };
  redis = { status: 'ready' };
  publish = vi.fn();
  run = vi.fn((_: unknown, work: () => unknown) => work());
  relay = new OutboxRelay(
    db as unknown as PrismaClient,
    redis as unknown as Redis,
    { publish } as unknown as JobPublisher,
    { run } as unknown as LogContext,
  );
});

afterEach(() => vi.useRealTimers());

const marked = () =>
  tx.outboxEvent.updateMany.mock.calls.map(([call]) => {
    const { where, data } = call as { where: { id: { in: string[] } }; data: object };
    return [Object.keys(data)[0], where.id.in];
  });

describe('one round of the relay', () => {
  it('leaves the events alone while Redis is away', async () => {
    redis.status = 'reconnecting';

    await expect(relay.sendWaiting()).resolves.toBe(0);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('sends each event with its institute and request, then marks it', async () => {
    tx.$queryRaw.mockResolvedValue([waiting('a', 'request-1'), waiting('b')]);

    await expect(relay.sendWaiting()).resolves.toBe(2);

    expect(publish.mock.calls).toEqual([
      [
        'messages',
        {
          eventId: 'a',
          tenantId: 'institute',
          type: 'student.absent',
          payload: {},
          requestId: 'request-1',
        },
      ],
      ['messages', { eventId: 'b', tenantId: 'institute', type: 'student.absent', payload: {} }],
    ]);
    expect(run.mock.calls[0]?.[0]).toEqual({
      requestId: 'request-1',
      tenantId: 'institute',
      jobId: 'a',
    });
    expect(marked()).toEqual([['publishedAt', ['a', 'b']]]);
  });

  it('sets an invalid event aside and sends the ones behind it', async () => {
    tx.$queryRaw.mockResolvedValue([waiting('bad'), waiting('good')]);
    publish.mockRejectedValueOnce(invalid());

    await expect(relay.sendWaiting()).resolves.toBe(1);
    expect(marked()).toEqual([
      ['publishedAt', ['good']],
      ['failedAt', ['bad']],
    ]);
  });

  it('stops the round when Redis fails, and keeps the rest waiting', async () => {
    tx.$queryRaw.mockResolvedValue([waiting('a'), waiting('b'), waiting('c')]);
    publish.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('connection lost'));

    await expect(relay.sendWaiting()).resolves.toBe(1);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(marked()).toEqual([['publishedAt', ['a']]]);
  });

  it('does not wait for ever for Redis', async () => {
    vi.useFakeTimers();
    tx.$queryRaw.mockResolvedValue([waiting('a')]);
    publish.mockReturnValue(new Promise(() => undefined));

    const round = relay.sendWaiting();
    await vi.advanceTimersByTimeAsync(5_000);

    await expect(round).resolves.toBe(0);
    expect(marked()).toEqual([]);
  });
});

describe('the relay loop', () => {
  beforeEach(() => void vi.useFakeTimers());

  it('runs every second and stops with the app', async () => {
    relay.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(db.$transaction).toHaveBeenCalledTimes(2);

    await relay.beforeApplicationShutdown();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(db.$transaction).toHaveBeenCalledTimes(2);
  });

  it('starts the next round at once after a full one', async () => {
    tx.$queryRaw
      .mockResolvedValueOnce(Array.from({ length: BATCH_SIZE }, (_, i) => waiting(String(i))))
      .mockResolvedValue([]);

    relay.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(1_100);

    expect(db.$transaction).toHaveBeenCalledTimes(2);
    await relay.beforeApplicationShutdown();
  });

  it('waits longer after the database fails, and carries on', async () => {
    db.$transaction.mockRejectedValueOnce(new Error('database is away'));

    relay.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(db.$transaction).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2_500);
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    await relay.beforeApplicationShutdown();
  });
});
