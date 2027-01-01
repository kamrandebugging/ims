import type { PrismaClient } from '@ims/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LateFees } from './late-fees.js';

afterEach(() => vi.useRealTimers());

const [one, two] = ['01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000002'];

function setUp(broken: { list?: boolean; first?: boolean; taken?: boolean } = {}) {
  /** Called after each late fee. */
  const hook = { added: () => {} };
  const added: string[] = [];
  const asked: Date[] = [];
  const tx = {
    $executeRaw: () => Promise.resolve(1),
    $queryRaw: (strings: TemplateStringsArray) =>
      broken.list
        ? Promise.reject(new Error('down'))
        : Promise.resolve(strings.join('').includes('status') ? [{ id: one }, { id: two }] : []),
    invoice: {
      findMany: ({ where }: { where: { tenantId: string; lateFeeFrom: { lte: Date } } }) => {
        if (broken.first && where.tenantId === one) return Promise.reject(new Error('broken'));
        asked.push(where.lateFeeFrom.lte);
        return Promise.resolve([{ id: where.tenantId }, { id: where.tenantId }]);
      },
      findFirst: () => Promise.resolve(broken.taken ? null : { lateFeePaisa: 5n }),
    },
    invoiceItem: {
      create: ({ data }: { data: { tenantId: string } }) => {
        added.push(data.tenantId);
        hook.added();
        return Promise.resolve({});
      },
    },
    auditLog: { create: () => Promise.resolve({}) },
  };
  const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };
  return { added, asked, hook, lateFees: new LateFees(db as unknown as PrismaClient) };
}

describe('the late fees', () => {
  it('are added for every institute soon after the start and then every hour', async () => {
    // Already the 16th in Pakistan.
    vi.useFakeTimers({ now: new Date('2027-01-15T19:30:00Z') });
    const { added, asked, lateFees } = setUp();
    lateFees.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(45_000);
    expect(added).toEqual([one, one, two, two]);
    expect(asked[0]).toEqual(new Date('2027-01-16'));
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(added).toHaveLength(8);
    await lateFees.beforeApplicationShutdown();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(added).toHaveLength(8);
  });

  it('go on after an institute with an error, or without a database', async () => {
    const { added, lateFees } = setUp({ first: true });
    await lateFees.run();
    expect(added).toEqual([two, two]);
    await expect(setUp({ list: true }).lateFees.run()).resolves.toBeUndefined();
  });

  it('stop after the invoice at hand when the worker shuts down', async () => {
    const { added, hook, lateFees } = setUp();
    let closed: Promise<void> | undefined;
    hook.added = () => void (closed ??= lateFees.beforeApplicationShutdown());
    await lateFees.run();
    await closed;
    expect(added).toEqual([one]);
    // Nothing starts again after that.
    await lateFees.run();
    expect(added).toEqual([one]);
  });

  it('add nothing when another worker was first', async () => {
    const { added, asked, lateFees } = setUp({ taken: true });
    await lateFees.run();
    expect(asked).toHaveLength(2);
    expect(added).toEqual([]);
  });
});
