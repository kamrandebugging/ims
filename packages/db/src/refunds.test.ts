import { describe, expect, it } from 'vitest';
import type { Prisma } from './generated/prisma/client.js';
import { postEntries } from './ledger.js';
import { checkMoney } from './money-check.js';
import { lockPayment, payBack, refundableOf } from './refunds.js';

type Row = Record<string, unknown>;
const tenantId = '01900000-0000-7000-8000-000000000001';

/** The tables that a refund reads and writes, in memory. */
function setUp(tables: Record<string, Row[]>) {
  const holds = (value: unknown, wanted: unknown): boolean => {
    if (typeof wanted !== 'object' || wanted === null) return value === wanted;
    if ('in' in wanted) return (wanted.in as unknown[]).includes(value);
    return 'not' in wanted && (value ?? null) !== wanted.not;
  };
  const table = (rows: Row[]) => {
    const find = (where: Row) =>
      rows.filter((row) => Object.entries(where).every(([name, one]) => holds(row[name], one)));
    const create = ({ data }: { data: Row }) => {
      const row = { id: `new-${rows.length}`, invoiceId: null, ...data };
      rows.push(row);
      return Promise.resolve(row);
    };
    return {
      create,
      createMany: ({ data }: { data: Row[] }) =>
        Promise.all(data.map((one) => create({ data: one }))),
      findMany: ({ where }: { where: Row }) => Promise.resolve(find(where)),
      updateMany: ({ where, data }: { where: Row; data: Row }) =>
        Promise.resolve(find(where).forEach((row) => Object.assign(row, data))),
    };
  };
  const locked: unknown[] = [];
  const names = ['account', 'ledgerEntry', 'installment', 'outboxEvent', 'refund'];
  const all: Record<string, Row[]> = {
    ...Object.fromEntries(names.map((name) => [name, [] as Row[]])),
    ...tables,
  };
  const tx = {
    ...Object.fromEntries(Object.entries(all).map(([name, rows]) => [name, table(rows)])),
    $queryRaw: (_: unknown, id: unknown) => Promise.resolve(void locked.push(id)),
  };
  return { all, locked, tx: tx as unknown as Prisma.TransactionClient };
}

const payment = {
  id: '01900000-0000-7000-8000-000000000002',
  tenantId,
  branchId: 'b1',
  studentId: 's2',
  amountPaisa: 1000n,
} as unknown as Parameters<typeof payBack>[2];
const paymentId = payment.id;
const refundId = '01900000-0000-7000-8000-000000000003';

/** Rs 10: 3 on an old invoice, 4 on a newer one, 3 in advance of which a third used 2. */
const world = () => {
  const invoice = (id: string, dueDate: string) => ({
    ...{ id, tenantId, branchId: 'b1', enrollmentId: 'e1', status: 'paid' },
    dueDate: new Date(dueDate),
  });
  const advance = { tenantId, studentId: 's2', refundId: null };
  return setUp({
    enrollment: [{ id: 'e1', tenantId, studentId: 's1' }],
    invoice: [
      invoice('old', '2026-05-10'),
      invoice('new', '2026-06-10'),
      invoice('later', '2026-07-10'),
    ],
    invoiceItem: [
      { tenantId, invoiceId: 'old', amountPaisa: 300n, installmentId: 'part' },
      { tenantId, invoiceId: 'new', amountPaisa: 400n },
      { tenantId, invoiceId: 'later', amountPaisa: 200n },
    ],
    installment: [{ id: 'part', tenantId, paidAt: new Date() }],
    paymentAllocation: [
      { tenantId, paymentId, invoiceId: 'old', amountPaisa: 300n },
      { tenantId, paymentId, invoiceId: 'new', amountPaisa: 400n },
    ],
    advanceEntry: [
      { ...advance, paymentId, invoiceId: null, amountPaisa: 300n },
      { ...advance, paymentId: null, invoiceId: 'later', amountPaisa: -200n },
    ],
  });
};

describe('a refund', () => {
  const after = async (amountPaisa: bigint) => {
    const { all, tx } = world();
    await payBack(tx, { id: refundId, amountPaisa }, payment);
    const sums = { debit: 0n, credit: 0n };
    for (const one of all['ledgerEntry']!) {
      sums.debit += one['debitPaisa'] as bigint;
      sums.credit += one['creditPaisa'] as bigint;
    }
    expect(sums.debit).toBe(sums.credit);
    expect(all['outboxEvent']).toMatchObject([{ queue: 'payments', type: 'payment.refunded' }]);
    return {
      status: all['invoice']!.map(({ status }) => status),
      parts: all['paymentAllocation']!.slice(2).map((one) => [
        one['invoiceId'],
        one['amountPaisa'],
      ]),
      advance: all['advanceEntry']!.slice(2).map((one) => [one['invoiceId'], one['amountPaisa']]),
      paidAt: all['installment']![0]!['paidAt'],
    };
  };

  it('takes the advance that nothing has used first', async () => {
    expect(await after(100n)).toMatchObject({
      status: ['paid', 'paid', 'paid'],
      parts: [],
      advance: [[null, -100n]],
    });
  });

  it('then opens the newest invoice of the payment', async () => {
    const { paidAt, ...rest } = await after(501n);
    expect(rest).toEqual({
      status: ['partial', 'unpaid', 'paid'],
      parts: [
        ['new', -400n],
        ['old', -1n],
      ],
      advance: [[null, -100n]],
    });
    expect(paidAt).toBeNull();
  });

  it('in full also opens a later invoice that had used the advance', async () => {
    expect(await after(1000n)).toMatchObject({
      status: ['unpaid', 'unpaid', 'unpaid'],
      advance: [
        ['later', 200n],
        [null, -300n],
      ],
    });
  });

  it('saves nothing when the records hold less than the refund', async () => {
    const { tx } = world();
    await expect(payBack(tx, { id: refundId, amountPaisa: 1001n }, payment)).rejects.toThrow(
      /less than the refund/,
    );
  });

  it('locks the payer and everybody whose invoice was paid', async () => {
    const { tx, locked } = world();
    await lockPayment(tx, payment);
    expect(locked).toEqual(['s1', 's2']);
  });

  it('can be for what is left after the ones that are open or approved', async () => {
    const one = { tenantId, paymentId };
    const { tx } = setUp({
      refund: [
        { ...one, status: 'pending', amountPaisa: 100n },
        { ...one, status: 'approved', amountPaisa: 200n },
        { ...one, status: 'rejected', amountPaisa: 500n },
      ],
    });
    expect(await refundableOf(tx, payment)).toBe(700n);
  });
});

it('the ledger refuses two sides that differ', async () => {
  const { tx, all } = setUp({});
  const lines = [
    { account: 'cash' as const, side: 'debit' as const, amountPaisa: 5n },
    { account: 'fees' as const, side: 'credit' as const, amountPaisa: 4n },
  ];
  await expect(postEntries(tx, tenantId, 'b1', { paymentId }, lines)).rejects.toThrow(/differ/);
  expect(all['ledgerEntry']).toEqual([]);
});

describe('the daily check', () => {
  const row = (branchId: string, kind: string, label: string, actual: bigint) => ({
    ...{ branchId, kind, label, sourceId: null, expected: 5n, actual },
  });
  const run = async (before: object | null, count: number) => {
    const saved: Row[] = [];
    const tx = {
      $queryRaw: () =>
        Promise.resolve([
          row('b1', 'branch_ledger', 'cash', 6n),
          row('b1', 'total', 'payments', 5n),
          row('b2', 'total', 'payments', 7n),
        ]),
      moneyCheck: {
        findFirst: () => Promise.resolve(before),
        createMany: ({ data }: { data: Row[] }) => {
          saved.push(...data);
          return Promise.resolve({ count });
        },
      },
    };
    const db = tx as unknown as Prisma.TransactionClient;
    return { saved, results: await checkMoney(db, tenantId, '2026-05-01') };
  };

  it('stores the sums and the differences of each branch', async () => {
    const { saved, results } = await run(null, 2);
    expect(results).toEqual([
      { branchId: 'b1', differences: 1 },
      { branchId: 'b2', differences: 0 },
    ]);
    expect(saved).toMatchObject([
      {
        paymentsPaisa: 5n,
        refundsPaisa: 0n,
        differenceCount: 1,
        differences: [{ kind: 'branch_ledger', expectedPaisa: 5, actualPaisa: 6 }],
      },
      { paymentsPaisa: 7n, differences: [] },
    ]);
  });

  it('has one result for a day, also with two workers', async () => {
    expect((await run({}, 2)).results).toBeNull();
    expect((await run(null, 0)).results).toBeNull();
  });
});
