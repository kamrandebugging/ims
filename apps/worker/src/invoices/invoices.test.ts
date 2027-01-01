import {
  createInvoice,
  findActiveInstitutes,
  findUnbilled,
  type PrismaClient,
  startDailyInvoices,
} from '@ims/db';
import { open } from '@ims/server';
import { UnrecoverableError } from 'bullmq';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoiceProcessor, invoicesGivenUp } from './invoice-job.js';
import { InvoicePlanner } from './invoice.worker.js';

vi.mock('@ims/db', async (original) => ({
  ...(await original<object>()),
  createInvoice: vi.fn(),
  findActiveInstitutes: vi.fn(),
  findUnbilled: vi.fn((_tx: unknown, _id: unknown, { period }: { period: string }) =>
    Promise.resolve(period === '2027-01-01' ? ['a', 'b', 'c'] : []),
  ),
  startDailyInvoices: vi.fn(),
}));

const [one, two] = ['01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000002'];
const key = Buffer.alloc(32);

/** Half of it is paid from the advance balance. */
const made = {
  invoiceNo: 'INV-0001',
  period: new Date('2027-01-01'),
  dueDate: new Date('2027-01-10'),
  items: [{ amountPaisa: 500_010n }, { amountPaisa: -5n }],
  advance: [{ amountPaisa: -250_000n }],
  enrollment: { student: { id: one, name: 'Ali Raza' } },
};

/** A database that remembers what is written to the job. */
function database(
  job: object | null = { day: new Date('2027-01-01'), createdBy: null },
  { linked = true, consent = true } = {},
) {
  const written: object[] = [];
  const events: object[] = [];
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    job: {
      updateMany: ({ data }: { data: object }) => Promise.resolve(written.push(data)),
      findFirst: () => Promise.resolve(job),
    },
    tenantSettings: { findFirst: () => Promise.resolve({ invoiceDay: 1 }) },
    studentGuardian: { findFirst: () => Promise.resolve(linked ? { guardianId: one } : null) },
    guardian: {
      findFirst: () =>
        Promise.resolve({ phone: '+920000000000', whatsappConsentedAt: consent && new Date() }),
    },
    outboxEvent: {
      create: ({ data }: { data: object }) => {
        events.push(data);
        return Promise.resolve({ id: one });
      },
    },
    invoice: {
      findUniqueOrThrow: () => Promise.resolve(made),
      count: ({ where }: { where: object }) => Promise.resolve('jobId' in where ? 0 : 4),
    },
  };
  const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };
  return { written, events, db: db as unknown as PrismaClient };
}

beforeEach(() => {
  vi.mocked(findActiveInstitutes).mockResolvedValue([one, two]);
  vi.mocked(startDailyInvoices).mockResolvedValue(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('the planner', () => {
  const days = () => vi.mocked(startDailyInvoices).mock.calls.map(([, id, day]) => [id, day]);

  it('asks for every institute soon after midnight in Pakistan', async () => {
    // 23:55 on the 31st of December in Pakistan.
    vi.useFakeTimers({ now: new Date('2026-12-31T18:55:00Z') });
    const planner = new InvoicePlanner(database().db);
    planner.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(days()).toEqual([
      [one, '2026-12-31'],
      [two, '2026-12-31'],
    ]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(days().slice(2)).toEqual([
      [one, '2027-01-01'],
      [two, '2027-01-01'],
    ]);
    await planner.beforeApplicationShutdown();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await planner.run();
    expect(days()).toHaveLength(4);
  });

  it('goes on after an institute with an error, or without a database', async () => {
    vi.mocked(startDailyInvoices)
      .mockRejectedValueOnce(new Error('broken'))
      .mockResolvedValue(false);
    const planner = new InvoicePlanner(database().db);
    await planner.run();
    expect(days()).toHaveLength(2);
    vi.mocked(findActiveInstitutes).mockRejectedValueOnce(new Error('down'));
    await expect(planner.run()).resolves.toBeUndefined();
  });
});

describe('the job', () => {
  const data = {
    eventId: one,
    tenantId: two,
    type: 'invoice.generate',
    payload: { jobId: one },
  };

  it('counts what was made, skipped and failed', async () => {
    const { db, written } = database();
    vi.mocked(createInvoice)
      .mockResolvedValueOnce({ outcome: 'no_plan' })
      .mockResolvedValueOnce({ outcome: 'nothing_due' })
      .mockRejectedValueOnce(new Error('lost'));
    await expect(invoiceProcessor(db, key)({ data })).rejects.toThrow('1 invoices');
    expect(written.at(-1)).toMatchObject({
      status: 'failed',
      done: 3,
      result: {
        created: 0,
        skipped: { alreadyThere: 4, withoutPlan: 1, nothingDue: 1 },
        failed: 1,
      },
    });
  });

  it('tells the main guardian what is left to pay, only with consent', async () => {
    vi.mocked(createInvoice).mockResolvedValue({ outcome: 'created', invoiceId: one });
    const { db, events } = database();
    await invoiceProcessor(db, key)({ data });
    expect(events).toHaveLength(3);
    const { payload } = events[0] as { payload: { sealed: string } };
    expect(JSON.parse(open(key, payload.sealed))).toEqual({
      to: { phone: '+920000000000' },
      template: 'invoice_created',
      values: {
        studentName: 'Ali Raza',
        invoiceNo: 'INV-0001',
        month: '2027-01',
        amount: '2500.05',
        dueDate: '2027-01-10',
      },
    });
    for (const reached of [{ linked: false }, { consent: false }]) {
      const other = database(undefined, reached);
      await invoiceProcessor(other.db, key)({ data });
      expect(other.events).toEqual([]);
    }
  });

  it('shows its progress, and looks only at the branch that was asked for', async () => {
    vi.mocked(createInvoice).mockResolvedValue({ outcome: 'exists' });
    vi.mocked(findUnbilled).mockResolvedValueOnce(Array.from({ length: 30 }, () => 'x'));
    const job = { day: new Date('2027-01-01'), createdBy: one, branchId: two };
    const { db, written } = database(job);
    await invoiceProcessor(db, key)({ data });
    expect(vi.mocked(findUnbilled).mock.calls[0]![2]).toMatchObject({ branchId: two });
    expect(written).toContainEqual({ done: 25, total: 33 });
    expect(written.at(-1)).toMatchObject({ status: 'done', done: 33, total: 33 });
  });

  it('does nothing when it is done, and never runs without a known kind', async () => {
    await invoiceProcessor(database(null).db, key)({ data });
    expect(createInvoice).not.toHaveBeenCalled();
    for (const wrong of [{ type: 'other' }, { payload: {} }]) {
      const job = { data: { ...data, ...wrong } };
      await expect(invoiceProcessor(database().db, key)(job)).rejects.toThrow(UnrecoverableError);
    }
  });

  it('is shown as failed when it stopped without a result', async () => {
    const { db, written } = database();
    await invoicesGivenUp(db, data);
    expect(written).toEqual([{ status: 'failed' }]);
    await invoicesGivenUp(db, undefined);
    await invoicesGivenUp(db, { ...data, payload: {} });
    expect(written).toHaveLength(1);
  });
});
