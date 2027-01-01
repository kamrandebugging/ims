import type { PrismaClient } from '@ims/db';
import { messageSchema } from '@ims/contracts';
import { deriveKey, open } from '@ims/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { testEnv } from '../test-env.js';
import { MoneyChecks } from './money-checks.js';

afterEach(() => vi.useRealTimers());

const [one, two] = ['01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000002'];
const key = deriveKey(testEnv.MESSAGE_SECRET, 'message');
const people = [
  { allBranches: true, branches: [], user: { phone: '+92001', email: 'owner@example.test' } },
  {
    allBranches: false,
    branches: [{ branchId: 'b1' }],
    user: { phone: null, email: 'a@example.test' },
  },
  { allBranches: false, branches: [{ branchId: 'b2' }], user: { phone: '+92002', email: null } },
  { allBranches: true, branches: [], user: { phone: null, email: null } },
];

function setUp(broken: 'list' | 'first' | null = null, differences = 1) {
  const sent: string[] = [];
  const audited: unknown[] = [];
  const days: unknown[] = [];
  const row = (kind: string, label: string, actual: bigint) => ({
    ...{ branchId: 'b1', kind, sourceId: one, label },
    ...{ expected: 5n, actual },
  });
  const tx = {
    $executeRaw: () => Promise.resolve(1),
    $queryRaw: (query: TemplateStringsArray | { strings: string[] }) => {
      if ('strings' in query) {
        const wrong = Array.from({ length: differences }, () => row('payment_parts', 'REC-1', 6n));
        return Promise.resolve([row('total', 'payments', 5n), ...wrong]);
      }
      if (broken === 'list') return Promise.reject(new Error('down'));
      const list = query.join('').includes('status');
      return Promise.resolve(list ? [{ id: one }, { id: two }] : []);
    },
    moneyCheck: {
      findFirst: ({ where }: { where: { tenantId: string } }) =>
        broken === 'first' && where.tenantId === one
          ? Promise.reject(new Error('broken'))
          : // The second institute has its result already.
            Promise.resolve(where.tenantId === two && broken === null ? {} : null),
      createMany: ({ data }: { data: { day: Date }[] }) => {
        days.push(data[0]!.day);
        return Promise.resolve({ count: data.length });
      },
    },
    membership: { findMany: () => Promise.resolve(people) },
    auditLog: {
      create: ({ data }: { data: object }) => {
        audited.push(data);
        return Promise.resolve({ id: one });
      },
    },
    outboxEvent: {
      create: ({ data }: { data: { payload: { sealed: string } } }) => {
        sent.push(data.payload.sealed);
        return Promise.resolve({ id: one });
      },
    },
  };
  const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };
  const checks = new MoneyChecks(db as unknown as PrismaClient, testEnv);
  const messages = () => sent.map((sealed) => messageSchema.parse(JSON.parse(open(key, sealed))));
  return { audited, days, checks, messages };
}

describe('the money checks', () => {
  it('run for the day in Pakistan and tell who is responsible for the branch', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-15T19:30:00Z') });
    const { audited, days, checks, messages } = setUp();
    checks.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(75_000);
    expect(days).toEqual([new Date('2027-01-16')]);
    expect(audited).toMatchObject([{ action: 'money_check.difference', tenantId: one }]);
    const values = { day: '2027-01-16', count: '1' };
    expect(messages()).toEqual([
      {
        to: { phone: '+92001' },
        fallback: 'owner@example.test',
        template: 'money_difference',
        values,
      },
      { to: { email: 'a@example.test' }, template: 'money_difference', values },
    ]);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(days).toHaveLength(2);
    await checks.beforeApplicationShutdown();
    await checks.run();
    expect(days).toHaveLength(2);
  });

  it('say nothing when everything matches', async () => {
    const { audited, days, checks, messages } = setUp(null, 0);
    await checks.run();
    expect([days.length, audited.length, messages().length]).toEqual([1, 0, 0]);
  });

  it('go on after an institute with an error, or without a database', async () => {
    const { days, checks } = setUp('first');
    await checks.run();
    expect(days).toHaveLength(1);
    await expect(setUp('list').checks.run()).resolves.toBeUndefined();
  });
});
