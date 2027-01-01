import { describe, expect, it } from 'vitest';
import type { Prisma } from './generated/prisma/client.js';
import {
  createInvoice,
  discountOfPart,
  dueDateOf,
  joiningPercent,
  monthBefore,
  monthOf,
} from './invoices.js';

type Row = Record<string, unknown>;
const tenantId = '01900000-0000-7000-8000-000000000001';
const date = (day: string) => new Date(day);

/** The few tables that an invoice reads and writes, in memory. */
function setUp(more: Record<string, Row[]> = {}) {
  let next = 0;
  const holds = (value: unknown, wanted: unknown): boolean => {
    if (wanted instanceof Date) return (value as Date).getTime() === wanted.getTime();
    if (typeof wanted !== 'object' || wanted === null) return value === wanted;
    return Object.entries(wanted).every(([test, limit]) =>
      test === 'in'
        ? (limit as unknown[]).includes(value)
        : test === 'lte'
          ? (value as Date) <= (limit as Date)
          : (value as Date) >= (limit as Date),
    );
  };
  const table = (rows: Row[]) => {
    const find = ({ where }: { where: Row }) =>
      rows.filter((row) =>
        Object.entries(where).every(([name, wanted]) =>
          name === 'OR'
            ? (wanted as Row[]).some((one) =>
                Object.entries(one).every(([n, w]) => holds(row[n], w)),
              )
            : holds(row[name], wanted),
        ),
      );
    const create = ({ data }: { data: Row }) => {
      const row = {
        id: `01900000-0000-7000-8000-${String((next += 1)).padStart(12, '0')}`,
        ...data,
      };
      rows.push(row);
      return Promise.resolve(row);
    };
    return {
      rows,
      create,
      createMany: ({ data }: { data: Row[] }) =>
        Promise.all(data.map((one) => create({ data: one }))),
      findMany: (query: { where: Row }) => Promise.resolve(find(query)),
      findFirst: (query: { where: Row }) => Promise.resolve(find(query)[0] ?? null),
      updateMany: ({ where, data }: { where: Row; data: Row }) =>
        Promise.resolve(find({ where }).forEach((row) => Object.assign(row, data))),
      update: () => Promise.resolve({ lastInvoiceNo: 7 }),
    };
  };
  const settings = {
    tenantId,
    invoiceDay: 1,
    dueDay: 10,
    graceDays: 5,
    lateFeePaisa: 20_000n,
    fullFeeUntilDay: 15,
    lateJoinPercent: 50,
    applyAdvance: true,
  };
  const enrolled = {
    id: 'e1',
    tenantId,
    batchId: 'b1',
    studentId: 's1',
    startedOn: date('2026-04-01'),
    previousId: null,
  };
  const tables = {
    enrollment: [enrolled],
    tenantSettings: [settings],
    batch: [{ id: 'b1', tenantId, courseId: 'c1', branchId: 'branch-1' }],
    feePlan: [plan('p1', 500_000n)],
    feePlanItem: [] as Row[],
    discount: [] as Row[],
    installment: [] as Row[],
    invoice: [] as Row[],
    invoiceItem: [] as Row[],
    advanceEntry: [] as Row[],
    account: [] as Row[],
    ledgerEntry: [] as Row[],
    auditLog: [] as Row[],
    ...more,
  };
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    ...Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, table(rows)])),
  } as unknown as Prisma.TransactionClient;
  const make = (month: string, day = `${month}-01`, enrollmentId = 'e1') =>
    createInvoice(tx, tenantId, enrollmentId, { period: `${month}-01`, day });
  /** The lines of the last invoice. */
  const lines = () => {
    const { id } = tables.invoice.at(-1)!;
    return tables.invoiceItem
      .filter((item) => item['invoiceId'] === id)
      .map((item) => [item['kind'], item['amountPaisa']]);
  };
  return { ...tables, make, lines, enrolled, settings };
}
function plan(id: string, amountPaisa: bigint, more: Row = {}): Row {
  const startsOn = date('2026-04-01');
  return {
    id,
    tenantId,
    courseId: 'c1',
    batchId: null,
    frequency: 'monthly',
    amountPaisa,
    startsOn,
    ...more,
  };
}
const discount = (id: string, more: Row): Row => ({
  id,
  tenantId,
  enrollmentId: 'e1',
  status: 'approved',
  amountPaisa: null,
  percent: null,
  startsOn: date('2026-04-01'),
  endsOn: date('2027-03-31'),
  ...more,
});
const part = (id: string, dueDate: string, amountPaisa: bigint): Row => ({
  id,
  tenantId,
  enrollmentId: 'e1',
  dueDate: date(dueDate),
  amountPaisa,
  paidAt: null,
});

describe('the lines of an invoice', () => {
  it('are the fee, the discounts and the items, which are charged once', async () => {
    const at = setUp({
      feePlanItem: [
        { tenantId, feePlanId: 'p1', kind: 'admission', amountPaisa: 100_000n },
        { tenantId, feePlanId: 'p1', kind: 'books', amountPaisa: 30_000n },
      ],
      discount: [
        discount('d1', { percent: 20 }),
        discount('d2', { amountPaisa: 50_000n }),
        discount('d3', { percent: 50, status: 'pending' }),
        discount('d4', { percent: 50, endsOn: date('2026-04-30') }),
      ],
    });
    expect(await at.make('2026-05')).toMatchObject({ outcome: 'created' });
    expect(at.lines()).toEqual([
      ['fee', 500_000n],
      ['discount', -100_000n],
      ['discount', -50_000n],
      ['admission', 100_000n],
      ['books', 30_000n],
    ]);
    expect(at.invoice[0]).toMatchObject({
      invoiceNo: 'INV-0007',
      branchId: 'branch-1',
      status: 'unpaid',
      period: date('2026-05-01'),
      dueDate: date('2026-05-10'),
      lateFeePaisa: 20_000n,
      lateFeeFrom: date('2026-05-16'),
    });
    await at.make('2026-06');
    expect(at.lines()).toEqual([
      ['fee', 500_000n],
      ['discount', -100_000n],
      ['discount', -50_000n],
    ]);
    expect(at.auditLog).toHaveLength(2);
  });

  it('use the price of the first day of the month', async () => {
    const at = setUp({
      feePlan: [plan('p1', 500_000n), plan('p2', 600_000n, { startsOn: date('2026-06-10') })],
    });
    // The run of June was late, and the new price counts from July.
    await at.make('2026-06', '2026-06-20');
    expect(at.lines()).toEqual([['fee', 500_000n]]);
    await at.make('2026-07');
    expect(at.lines()).toEqual([['fee', 600_000n]]);
  });

  it('use the price of today when the institute had none before', async () => {
    const at = setUp({ feePlan: [plan('p1', 500_000n, { startsOn: date('2026-06-05') })] });
    expect(await at.make('2026-06', '2026-06-04')).toEqual({ outcome: 'no_plan' });
    expect(await at.make('2026-05', '2026-06-05')).toEqual({ outcome: 'no_plan' });
    expect(await at.make('2026-06', '2026-06-05')).toMatchObject({ outcome: 'created' });
  });

  it('charge a course once', async () => {
    const at = setUp({ feePlan: [plan('p1', 900_000n, { frequency: 'course' })] });
    await at.make('2026-05');
    expect(at.lines()).toEqual([['fee', 900_000n]]);
    expect(await at.make('2026-06')).toEqual({ outcome: 'nothing_due' });
    expect(await at.make('2026-05')).toEqual({ outcome: 'exists' });
    // A cancelled invoice charges nothing.
    at.invoice[0]!['status'] = 'cancelled';
    expect(await at.make('2026-06')).toMatchObject({ outcome: 'created' });
  });

  it('charge the installments of the month, with their part of the discount', async () => {
    const at = setUp({
      feePlan: [plan('p1', 1_000_000n, { frequency: 'semester' })],
      discount: [discount('d1', { amountPaisa: 100_000n })],
      installment: [
        part('i3', '2026-08-31', 333_333n),
        part('i1', '2026-05-31', 333_334n),
        part('i2', '2026-06-01', 333_333n),
      ],
    });
    const discounts: bigint[] = [];
    for (const month of ['2026-05', '2026-06', '2026-08']) {
      await at.make(month);
      const [fee, less] = at.lines();
      expect(fee![0]).toBe('fee');
      discounts.push(less![1] as bigint);
      if (month === '2026-06') {
        expect(await at.make('2026-07')).toEqual({ outcome: 'nothing_due' });
      }
    }
    expect(discounts).toEqual([-33_333n, -33_333n, -33_334n]);
    expect(at.invoiceItem.map((item) => item['installmentId'] ?? null)).toEqual([
      'i1',
      null,
      'i2',
      null,
      'i3',
      null,
    ]);
  });

  it('do not charge a student twice after a transfer', async () => {
    const at = setUp({
      feePlanItem: [{ tenantId, feePlanId: 'p1', kind: 'admission', amountPaisa: 100_000n }],
    });
    at.batch.push({ id: 'b2', tenantId, courseId: 'c1', branchId: 'branch-2' });
    const startedOn = date('2026-05-20');
    at.enrollment.push({
      ...at.enrolled,
      id: 'e2',
      batchId: 'b2',
      startedOn,
      previousId: 'e1',
    } as never);
    await at.make('2026-05');
    expect(await at.make('2026-05', '2026-05-21', 'e2')).toEqual({ outcome: 'nothing_due' });
    await at.make('2026-06', '2026-06-01', 'e2');
    expect(at.lines()).toEqual([['fee', 500_000n]]);
    expect(at.invoice.at(-1)).toMatchObject({ branchId: 'branch-2' });
  });

  it('charge the full month when a transfer comes before the invoice', async () => {
    const at = setUp();
    const startedOn = date('2026-05-20');
    at.enrollment.push({ ...at.enrolled, id: 'e2', startedOn, previousId: 'e1' } as never);
    await at.make('2026-05', '2026-05-21', 'e2');
    expect(at.lines()).toEqual([['fee', 500_000n]]);
  });
});

describe('the advance balance', () => {
  const money = (amountPaisa: bigint): Row => ({ tenantId, studentId: 's1', amountPaisa });

  it('pays the next invoices until it is used', async () => {
    const at = setUp({ advanceEntry: [money(700_000n)] });
    const states = [];
    for (const month of ['2026-05', '2026-06', '2026-07']) {
      await at.make(month);
      states.push(at.invoice.at(-1)!['status']);
    }
    expect(states).toEqual(['paid', 'partial', 'unpaid']);
    expect(at.advanceEntry.map((one) => one['amountPaisa'])).toEqual([
      700_000n,
      -500_000n,
      -200_000n,
    ]);
  });

  it('stays when the institute does not want that', async () => {
    const at = setUp({ advanceEntry: [money(700_000n)] });
    at.settings.applyAdvance = false;
    await at.make('2026-05');
    expect(at.invoice[0]).toMatchObject({ status: 'unpaid' });
    expect(at.advanceEntry).toHaveLength(1);
  });

  it('marks an installment that it pays in full', async () => {
    const at = setUp({
      feePlan: [plan('p1', 200n, { frequency: 'course' })],
      installment: [part('i1', '2026-05-05', 100n), part('i2', '2026-06-05', 100n)],
      advanceEntry: [money(150n)],
    });
    await at.make('2026-05');
    await at.make('2026-06');
    expect(at.installment.map((one) => one['paidAt'] !== null)).toEqual([true, false]);
  });

  it('is not needed when a discount takes everything', async () => {
    const at = setUp({
      discount: [discount('d1', { percent: 100 })],
      advanceEntry: [money(5n)],
    });
    await at.make('2026-05');
    expect(at.lines()).toEqual([
      ['fee', 500_000n],
      ['discount', -500_000n],
    ]);
    expect(at.invoice[0]).toMatchObject({ status: 'paid' });
    expect(at.advanceEntry).toHaveLength(1);
  });
});

describe('joining in the middle of a month', () => {
  const join = async (startedOn: string, rule: object = {}, fee = 500_001n) => {
    const at = setUp({
      feePlan: [plan('p1', fee)],
      feePlanItem: [{ tenantId, feePlanId: 'p1', kind: 'admission', amountPaisa: 100n }],
      discount: [discount('d1', { percent: 10 })],
    });
    Object.assign(at.settings, rule);
    at.enrolled.startedOn = date(startedOn);
    await at.make(startedOn.slice(0, 7), startedOn);
    return at;
  };

  it('costs the full fee up to the 15th and half of it from the 16th', async () => {
    expect((await join('2026-05-15')).lines()[0]).toEqual(['fee', 500_001n]);
    const late = await join('2026-05-16');
    // Half a paisa is rounded up, the discount is halved too, and the admission stays whole.
    expect(late.lines()).toEqual([
      ['fee', 250_001n],
      ['discount', -25_000n],
      ['admission', 100n],
    ]);
    expect(late.invoiceItem[0]).toMatchObject({ percent: 50 });
    // The next month is whole again.
    await late.make('2026-06');
    expect(late.lines()[0]).toEqual(['fee', 500_001n]);
  });

  it('follows the rule of the institute', async () => {
    const early = { fullFeeUntilDay: 5, lateJoinPercent: 75 };
    expect((await join('2026-05-06', early, 1_000n)).lines()[0]).toEqual(['fee', 750n]);
    const free = await join('2026-05-16', { lateJoinPercent: 0 });
    expect(free.lines()).toEqual([['admission', 100n]]);
  });

  it('does not change the fee of a whole course', async () => {
    const at = setUp({ feePlan: [plan('p1', 900n, { frequency: 'course' })] });
    at.enrolled.startedOn = date('2026-05-20');
    await at.make('2026-05', '2026-05-20');
    expect(at.lines()).toEqual([['fee', 900n]]);
  });

  it('counts only in the month of joining', () => {
    const rule = { fullFeeUntilDay: 15, lateJoinPercent: 50 };
    expect(joiningPercent(rule, '2026-05-31', '2026-05-01')).toBe(50);
    expect(joiningPercent(rule, '2026-05-31', '2026-06-01')).toBe(100);
    expect(joiningPercent(rule, '2025-05-31', '2026-05-01')).toBe(100);
  });
});

it('gives everybody time to pay', () => {
  const rule = { invoiceDay: 1, dueDay: 10 };
  expect(dueDateOf(rule, '2026-05-01', '2026-05-01')).toBe('2026-05-10');
  expect(dueDateOf(rule, '2026-05-01', '2026-05-10')).toBe('2026-05-10');
  expect(dueDateOf(rule, '2026-05-01', '2026-05-20')).toBe('2026-05-29');
  // Joined on the 31st of January, and the invoice was made the night after.
  expect(dueDateOf(rule, '2027-01-01', '2027-02-01')).toBe('2027-02-10');
});

it('knows the months', () => {
  expect(monthOf('2028-02-29')).toBe('2028-02-01');
  expect(monthBefore('2027-01-01')).toBe('2026-12-01');
  expect(monthBefore('2028-03-01')).toBe('2028-02-01');
});

it('shares a discount over the parts without losing a paisa', () => {
  const amounts = [333_334n, 333_333n, 333_333n];
  for (const discount of [1n, 99_999n, 1_000_000n]) {
    let before = 0n;
    let sum = 0n;
    for (const amount of amounts) {
      const taken = discountOfPart(discount, { before, amount, total: 1_000_000n });
      expect(taken).toBeLessThanOrEqual(amount);
      sum += taken;
      before += amount;
    }
    expect(sum).toBe(discount);
  }
});
