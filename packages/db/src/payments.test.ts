import { describe, expect, it } from 'vitest';
import type { Prisma } from './generated/prisma/client.js';
import {
  lockStudents,
  type OpenInvoice,
  openInvoices,
  savePayment,
  sharePayment,
} from './payments.js';

const open = (id: string, remainingPaisa: bigint): OpenInvoice => ({
  id,
  remainingPaisa,
  invoiceNo: id,
  studentId: 's1',
  period: '2026-05-01',
  dueDate: '2026-05-10',
  status: 'unpaid',
});

describe('a payment', () => {
  const invoices = [open('old', 500n), open('middle', 300n), open('new', 200n)];
  const share = (amount: bigint, chosen?: string[]) => {
    const { parts, advancePaisa } = sharePayment(amount, invoices, chosen);
    const got = Object.fromEntries(parts.map((one) => [one.invoice.id, one.amountPaisa]));
    return { ...got, advance: advancePaisa };
  };

  it('fills the oldest invoice first', () => {
    expect(share(1n)).toEqual({ old: 1n, middle: 0n, new: 0n, advance: 0n });
    expect(share(500n)).toEqual({ old: 500n, middle: 0n, new: 0n, advance: 0n });
    expect(share(650n)).toEqual({ old: 500n, middle: 150n, new: 0n, advance: 0n });
  });

  it('becomes an advance when everything is paid', () => {
    expect(share(1001n)).toEqual({ old: 500n, middle: 300n, new: 200n, advance: 1n });
    expect(sharePayment(7n, [])).toEqual({ parts: [], advancePaisa: 7n });
  });

  it('goes to the chosen invoices first, in their order', () => {
    expect(share(250n, ['new'])).toEqual({ new: 200n, old: 50n, middle: 0n, advance: 0n });
    expect(share(400n, ['middle', 'new'])).toEqual({
      middle: 300n,
      new: 100n,
      old: 0n,
      advance: 0n,
    });
  });

  it('is never more or less than its parts and the advance', () => {
    for (let amount = 1n; amount < 1200n; amount += 7n) {
      const { parts, advancePaisa } = sharePayment(amount, invoices, ['middle']);
      const sum = parts.reduce((total, part) => total + part.amountPaisa, advancePaisa);
      expect(sum).toBe(amount);
      expect(parts.every((p) => p.amountPaisa <= p.invoice.remainingPaisa)).toBe(true);
    }
  });
});

describe('the unpaid invoices', () => {
  const tenantId = '01900000-0000-7000-8000-000000000001';
  const day = (value: string) => new Date(value);
  const setUp = () => {
    const calls: [string, unknown][] = [];
    const rows = (found: object[]) => ({ findMany: () => Promise.resolve(found) });
    const save = (name: string, answer: object = {}) => ({
      create: ({ data }: { data: object }) => {
        calls.push([name, data]);
        return Promise.resolve({ id: `${name}-1`, ...data, ...answer });
      },
      updateMany: (query: object) => {
        calls.push([name, query]);
        return Promise.resolve({ count: 1 });
      },
    });
    const invoice = (id: string, dueDate: string) => ({
      id,
      invoiceNo: id,
      enrollmentId: 'e1',
      period: day('2026-05-01'),
      dueDate: day(dueDate),
      status: 'unpaid',
    });
    const tx = {
      locked: [] as string[],
      $queryRaw: (_: unknown, id: string) => Promise.resolve(void tx.locked.push(id)),
      enrollment: rows([{ id: 'e1', studentId: 's1' }]),
      invoice: {
        ...rows([
          invoice('b', '2026-06-10'),
          invoice('c', '2026-05-10'),
          invoice('a', '2026-05-10'),
        ]),
        ...save('invoice'),
        findFirst: () => Promise.resolve(null),
      },
      invoiceItem: rows([
        { invoiceId: 'a', amountPaisa: 900n, installmentId: 'part-1' },
        { invoiceId: 'a', amountPaisa: -100n, installmentId: null },
        { invoiceId: 'b', amountPaisa: 50n, installmentId: null },
        { invoiceId: 'c', amountPaisa: 50n, installmentId: null },
      ]),
      advanceEntry: { ...rows([{ invoiceId: 'a', amountPaisa: -300n }]), ...save('advance') },
      paymentAllocation: {
        ...rows([{ invoiceId: 'a', amountPaisa: 200n }]),
        ...save('allocation'),
      },
      installment: save('installment'),
      payment: save('payment'),
      outboxEvent: save('event'),
      account: rows(['cash', 'fees', 'advance'].map((code) => ({ id: `account-${code}`, code }))),
      ledgerEntry: {
        createMany: ({ data }: { data: object[] }) => {
          calls.push(...data.map((one): [string, unknown] => ['ledger', one]));
          return Promise.resolve({ count: data.length });
        },
      },
      tenantSettings: { update: () => Promise.resolve({ lastReceiptNo: 12 }) },
    };
    return { calls, locked: tx.locked, tx: tx as unknown as Prisma.TransactionClient };
  };

  it('come the oldest first, with what is left to pay', async () => {
    const { tx, locked } = setUp();
    const found = await openInvoices(tx, tenantId, ['s1'], '2026-06-20');
    expect(found.map(({ id, remainingPaisa }) => [id, remainingPaisa])).toEqual([
      ['a', 300n],
      ['c', 50n],
      ['b', 50n],
    ]);
    // Each one is checked for a late fee, always in the same order.
    expect(locked).toEqual(['a', 'b', 'c']);
  });

  it('are locked by student in one order', async () => {
    const { tx, locked } = setUp();
    await lockStudents(tx, ['s2', 's1']);
    expect(locked).toEqual(['s1', 's2']);
  });

  it('get their part, their status and a receipt', async () => {
    const { tx, calls } = setUp();
    const found = await openInvoices(tx, tenantId, ['s1']);
    const payment = {
      tenantId,
      branchId: 'branch-1',
      studentId: 's1',
      provider: 'cash' as const,
      amountPaisa: 320n,
      paidOn: '2026-06-20',
      receivedBy: 'u1',
    };
    const row = await savePayment(tx, payment, sharePayment(320n, found));
    expect(row.receiptNo).toBe('REC-0012');
    const of = (name: string) => calls.filter(([one]) => one === name).map(([, data]) => data);
    expect(of('allocation')).toMatchObject([
      { invoiceId: 'a', amountPaisa: 300n },
      { invoiceId: 'c', amountPaisa: 20n },
    ]);
    expect(of('invoice')).toMatchObject([
      { where: { id: 'a' }, data: { status: 'paid' } },
      { where: { id: 'c' }, data: { status: 'partial' } },
    ]);
    expect(of('installment')).toHaveLength(1);
    expect(of('advance')).toEqual([]);
    expect(of('event')).toMatchObject([{ type: 'receipt.create' }]);
    expect(of('ledger')).toMatchObject([
      { accountId: 'account-cash', debitPaisa: 320n, creditPaisa: 0n, paymentId: 'payment-1' },
      { accountId: 'account-fees', debitPaisa: 0n, creditPaisa: 320n },
    ]);

    const all = await savePayment(tx, payment, sharePayment(1000n, found));
    expect(all.id).toBe('payment-1');
    expect(of('advance')).toMatchObject([{ paymentId: 'payment-1', amountPaisa: 600n }]);
  });
});
