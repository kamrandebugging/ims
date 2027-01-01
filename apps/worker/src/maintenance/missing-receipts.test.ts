import type { PrismaClient } from '@ims/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MissingReceipts } from './missing-receipts.js';

afterEach(() => vi.useRealTimers());

const [one, two] = ['01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000002'];

function setUp(broken = false) {
  const asked: unknown[] = [];
  const before: Date[] = [];
  const tx = {
    $executeRaw: () => Promise.resolve(1),
    $queryRaw: (strings: TemplateStringsArray) =>
      broken
        ? Promise.reject(new Error('down'))
        : Promise.resolve(strings.join('').includes('status') ? [{ id: one }, { id: two }] : []),
    payment: {
      findMany: ({ where }: { where: { tenantId: string; createdAt: { lt: Date } } }) => {
        before.push(where.createdAt.lt);
        return Promise.resolve(where.tenantId === one ? [{ id: two }] : []);
      },
    },
    outboxEvent: {
      create: ({ data }: { data: object }) => {
        asked.push(data);
        return Promise.resolve({ id: one });
      },
    },
  };
  const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };
  return { asked, before, receipts: new MissingReceipts(db as unknown as PrismaClient) };
}

describe('receipts that are missing', () => {
  it('are asked for again each hour, when they are late', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-15T10:00:00Z') });
    const { asked, before, receipts } = setUp();
    receipts.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(asked).toMatchObject([
      { queue: 'documents', type: 'receipt.create', tenantId: one, payload: { paymentId: two } },
    ]);
    expect(before[0]).toEqual(new Date('2027-01-15T09:31:30Z'));
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(asked).toHaveLength(2);
    await receipts.beforeApplicationShutdown();
    await receipts.run();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(asked).toHaveLength(2);
  });

  it('wait for the next hour without a database', async () => {
    const { asked, receipts } = setUp(true);
    await expect(receipts.run()).resolves.toBeUndefined();
    expect(asked).toEqual([]);
  });
});
