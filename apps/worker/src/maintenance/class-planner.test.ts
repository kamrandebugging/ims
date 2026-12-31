import type { PrismaClient } from '@ims/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClassPlanner } from './class-planner.js';

afterEach(() => vi.useRealTimers());

const [one, two] = ['01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000002'];

function setUp(broken: { list?: boolean; first?: boolean } = {}) {
  const planned: string[] = [];
  const tx = {
    $executeRaw: () => Promise.resolve(1),
    $queryRaw: (strings: TemplateStringsArray) =>
      broken.list
        ? Promise.reject(new Error('down'))
        : Promise.resolve(strings.join('').includes('status') ? [{ id: one }, { id: two }] : []),
    batch: {
      findMany: ({ where }: { where: { tenantId: string } }) => {
        if (broken.first && where.tenantId === one) return Promise.reject(new Error('broken'));
        planned.push(where.tenantId);
        return Promise.resolve([]);
      },
    },
    batchTime: { findMany: () => Promise.resolve([]) },
    academicSession: { findMany: () => Promise.resolve([]) },
    classSession: { findMany: () => Promise.resolve([]) },
  };
  const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };
  return { planned, planner: new ClassPlanner(db as unknown as PrismaClient) };
}

describe('the planner of classes', () => {
  it('visits every institute after half a minute and then every hour', async () => {
    vi.useFakeTimers();
    const { planned, planner } = setUp();
    planner.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(planned).toEqual([one, two]);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(planned).toHaveLength(4);
    await planner.beforeApplicationShutdown();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(planned).toHaveLength(4);
  });

  it('goes on after an institute with an error, or without a database', async () => {
    const { planned, planner } = setUp({ first: true });
    await planner.run();
    expect(planned).toEqual([two]);
    await expect(setUp({ list: true }).planner.run()).resolves.toBeUndefined();
  });
});
