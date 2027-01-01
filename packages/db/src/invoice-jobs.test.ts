import { describe, expect, it } from 'vitest';
import type { Prisma } from './generated/prisma/client.js';
import { runsOf, startDailyInvoices, startInvoices } from './invoice-jobs.js';

const tenantId = '01900000-0000-7000-8000-000000000001';
const jobId = '01900000-0000-7000-8000-000000000002';
const branchId = '01900000-0000-7000-8000-000000000003';

describe('the months of a run', () => {
  it('are the month before, and this one from the invoice day on', () => {
    const before = { day: '2027-01-04', addedBefore: new Date('2027-01-03T19:00:00Z') };
    expect(runsOf({ invoiceDay: 5 }, { day: '2027-01-04', byPerson: false })).toEqual([
      { ...before, period: '2026-12-01' },
    ]);
    const now = runsOf({ invoiceDay: 5 }, { day: '2027-01-05', byPerson: false });
    expect(now.map(({ period }) => period)).toEqual(['2026-12-01', '2027-01-01']);
  });

  it('are both, for everybody, when a person asks', () => {
    expect(runsOf({ invoiceDay: 5 }, { day: '2027-01-02', byPerson: true, branchId })).toEqual([
      { day: '2027-01-02', period: '2026-12-01', branchId },
      { day: '2027-01-02', period: '2027-01-01', branchId },
    ]);
  });
});

/** What a start reads and writes. */
function setUp({ fees = true, waiting = 1, taken = false, atWork = false } = {}) {
  const events: unknown[] = [];
  const searches: { where: { createdAt: object } }[] = [];
  const tx = {
    tenant: { findUniqueOrThrow: () => Promise.resolve({ type: 'school', plan: 'trial' }) },
    tenantFeature: { findMany: () => Promise.resolve(fees ? [{ feature: 'fees' }] : []) },
    tenantSettings: { findUniqueOrThrow: () => Promise.resolve({ invoiceDay: 1 }) },
    enrollment: {
      findMany: (query: (typeof searches)[number]) => {
        searches.push(query);
        return Promise.resolve(Array.from({ length: waiting }, () => ({ id: jobId })));
      },
    },
    job: {
      createManyAndReturn: () => Promise.resolve(taken ? [] : [{ id: jobId }]),
      create: () => Promise.resolve({ id: jobId }),
      findFirst: () => Promise.resolve(atWork ? { id: jobId } : null),
    },
    outboxEvent: {
      create: ({ data }: { data: object }) => {
        events.push(data);
        return Promise.resolve({ id: jobId });
      },
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, events, searches };
}

describe('the job of a day', () => {
  it('starts when somebody waits for an invoice', async () => {
    const { tx, events, searches } = setUp();
    expect(await startDailyInvoices(tx, tenantId, '2027-01-01')).toBe(true);
    expect(events).toMatchObject([
      { queue: 'scheduled', type: 'invoice.generate', tenantId, payload: { jobId } },
    ]);
    // Last month only for those who were added in it, by the calendar of Pakistan.
    expect(searches.map(({ where }) => where.createdAt)).toEqual([
      { gte: new Date('2026-11-30T19:00:00Z'), lt: new Date('2026-12-31T19:00:00Z') },
      { lt: new Date('2026-12-31T19:00:00Z') },
    ]);
  });

  it('does not start without fees, without anybody, or a second time', async () => {
    for (const reason of [{ fees: false }, { waiting: 0 }, { taken: true }]) {
      const { tx, events } = setUp(reason);
      expect(await startDailyInvoices(tx, tenantId, '2027-01-01')).toBe(false);
      expect(events).toEqual([]);
    }
  });

  it('is one job for a person who taps twice', async () => {
    const wanted = { day: '2027-01-01', branchId: null, createdBy: branchId };
    const first = setUp();
    expect(await startInvoices(first.tx, tenantId, wanted)).toEqual({ jobId, isNew: true });
    expect(first.events).toHaveLength(1);
    const second = setUp({ atWork: true });
    expect(await startInvoices(second.tx, tenantId, wanted)).toEqual({ jobId, isNew: false });
    expect(second.events).toEqual([]);
  });
});
