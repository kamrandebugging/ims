import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkMoney,
  createInvoice,
  createPrismaClient,
  lockPayment,
  openInvoices,
  payBack,
  type Prisma,
  type PrismaClient,
  refundableOf,
  savePayment,
  sharePayment,
  withInstitute,
} from '../src/index.js';
import { type Classroom, classroom, refused } from './support/classroom.js';
import { inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

type Transaction = Prisma.TransactionClient;
const date = (day: string) => new Date(day);

/** A student who pays Rs 5,000 each month. */
async function paying(tx: Transaction, tenantId: string): Promise<Classroom> {
  const at = await classroom(tx, tenantId);
  await tx.feePlan.create({
    data: {
      ...{ tenantId, courseId: at.courseId, frequency: 'monthly', amountPaisa: 500_000n },
      startsOn: date('2026-04-01'),
      createdBy: at.userId,
    },
  });
  return at;
}
const inClassroom = (work: (tx: Transaction, at: Classroom) => unknown) => {
  const tenantId = randomUUID();
  return inRollback(db, tenantId, async (tx) => work(tx, await paying(tx, tenantId)));
};
const bill = (tx: Transaction, at: Classroom, month: string) =>
  createInvoice(tx, at.tenantId, at.enrollmentId, { period: month, day: month });
async function pay(tx: Transaction, at: Classroom, amountPaisa: bigint) {
  const { tenantId, branchId, studentId, userId: receivedBy } = at;
  return savePayment(
    tx,
    {
      ...{ tenantId, branchId, studentId, receivedBy, amountPaisa },
      provider: 'cash',
      paidOn: '2026-05-05',
    },
    sharePayment(amountPaisa, await openInvoices(tx, tenantId, [studentId])),
  );
}
async function giveBack(
  tx: Transaction,
  at: Classroom,
  payment: Awaited<ReturnType<typeof pay>>,
  amountPaisa: bigint,
) {
  const { tenantId, branchId, userId } = at;
  await lockPayment(tx, payment);
  const refund = await tx.refund.create({
    data: {
      ...{ tenantId, branchId, paymentId: payment.id, amountPaisa, reason: 'Test' },
      ...{ status: 'approved', requestedBy: userId, decidedBy: userId, decidedAt: new Date() },
    },
  });
  await payBack(tx, refund, payment);
  return refund;
}
/** The rules that the database checks at the end of a transaction. */
const atTheEnd = async (tx: Transaction) => {
  await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
  await tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;
};
const differences = async (tx: Transaction, { tenantId }: Classroom, day: string) => {
  await checkMoney(tx, tenantId, day);
  const [found] = await tx.moneyCheck.findMany({ where: { tenantId, day: date(day) } });
  return found!;
};

describe('the ledger in the database', () => {
  it('never lets a payment exist without its entries and parts', async () => {
    await inClassroom(async (tx, at) => {
      await pay(tx, at, 1_000n);
      await atTheEnd(tx);
      const copy = `INSERT INTO payments (tenant_id, branch_id, student_id, provider, receipt_no,
          amount_paisa, paid_on, received_by)
        SELECT tenant_id, branch_id, student_id, provider, 'REC-2', 5, paid_on, received_by
        FROM payments`;
      await tx.$executeRawUnsafe(copy);
      await expect(atTheEnd(tx)).rejects.toThrow(/needs its parts and its ledger entries/);
    });
  });

  it('refuses a commit with a payment alone', async () => {
    const tenantId = randomUUID();
    const run = withInstitute(db, tenantId, async (tx) => {
      const { branchId, studentId, userId: receivedBy } = await classroom(tx, tenantId);
      await tx.payment.create({
        data: {
          ...{ tenantId, branchId, studentId, receivedBy, provider: 'cash', receiptNo: 'REC-1' },
          amountPaisa: 5n,
          paidOn: date('2026-05-05'),
        },
      });
    });
    await expect(run).rejects.toThrow(/needs its parts and its ledger entries/);
  });

  it('refuses two sides that differ', async () => {
    await inClassroom(async (tx, at) => {
      await pay(tx, at, 1_000n);
      await tx.$executeRaw`
        INSERT INTO ledger_entries (tenant_id, branch_id, account_id, debit_paisa, credit_paisa, payment_id)
        SELECT tenant_id, branch_id, (SELECT id FROM accounts WHERE code = 'fees'), 5, 0, id
        FROM payments`;
      await expect(atTheEnd(tx)).rejects.toThrow(/two sides of the ledger differ/);
    });
  });

  it('refuses an approved refund without its entries', async () => {
    await inClassroom(async (tx, at) => {
      const { id: paymentId } = await pay(tx, at, 1_000n);
      const { tenantId, branchId, userId } = at;
      await tx.refund.create({
        data: {
          ...{ tenantId, branchId, paymentId, amountPaisa: 5n, reason: 'Test' },
          ...{ status: 'approved', requestedBy: userId, decidedBy: userId },
          decidedAt: new Date(),
        },
      });
      await expect(atTheEnd(tx)).rejects.toThrow(/refund needs its parts/);
    });
  });

  it('cannot be changed or deleted, and a decision stays', async () => {
    await inClassroom(async (tx, at) => {
      const payment = await pay(tx, at, 1_000n);
      await giveBack(tx, at, payment, 400n);
      for (const statement of [
        'DELETE FROM ledger_entries',
        'UPDATE ledger_entries SET debit_paisa = 1',
        'DELETE FROM refunds',
        'UPDATE refunds SET amount_paisa = 1',
        'UPDATE accounts SET code = code',
        'DELETE FROM money_checks',
        'UPDATE money_checks SET difference_count = 0',
      ]) {
        await refused(tx, statement, /permission denied/);
      }
      await refused(tx, "UPDATE refunds SET status = 'rejected'", /cannot be changed or deleted/);
      await refused(
        tx,
        `INSERT INTO ledger_entries (tenant_id, branch_id, account_id, debit_paisa, credit_paisa, payment_id)
         SELECT tenant_id, branch_id, account_id, debit_paisa, credit_paisa, payment_id
         FROM ledger_entries WHERE payment_id IS NOT NULL`,
        /ledger_entries_one_per_payment|already exists/,
      );
    });
  });
});

describe('the daily check', () => {
  it('finds nothing wrong after every kind of movement, for each branch', async () => {
    await inClassroom(async (tx, at) => {
      await bill(tx, at, '2026-05-01');
      await pay(tx, at, 200_033n);
      const big = await pay(tx, at, 700_001n);
      await bill(tx, at, '2026-06-01');
      await giveBack(tx, at, big, 333n);
      await giveBack(tx, at, big, 699_668n);
      await pay(tx, at, 1_500_000n);
      await bill(tx, at, '2026-07-01');
      await atTheEnd(tx);
      const other = await tx.branch.create({ data: { tenantId: at.tenantId, name: 'North' } });
      const found = await differences(tx, at, '2026-07-02');
      expect(found).toMatchObject({ differenceCount: 0, differences: [] });
      const { paymentsPaisa, refundsPaisa, allocatedPaisa, advancePaisa, ledgerPaisa } = found;
      expect([paymentsPaisa, refundsPaisa]).toEqual([2_400_034n, 700_001n]);
      expect(allocatedPaisa + advancePaisa).toBe(1_700_033n);
      expect(ledgerPaisa).toBe(1_700_033n);
      const all = await tx.moneyCheck.findMany({ where: { tenantId: at.tenantId } });
      expect(all.map(({ branchId }) => branchId).sort()).toEqual([at.branchId, other.id].sort());
    });
  });

  it('runs once for a day', async () => {
    await inClassroom(async (tx, { tenantId, branchId }) => {
      expect(await checkMoney(tx, tenantId, '2026-07-02')).toEqual([{ branchId, differences: 0 }]);
      expect(await checkMoney(tx, tenantId, '2026-07-02')).toBeNull();
      expect(await checkMoney(tx, tenantId, '2026-07-03')).toHaveLength(1);
    });
  });

  it('finds a part that was added by mistake, with its source', async () => {
    await inClassroom(async (tx, at) => {
      await bill(tx, at, '2026-05-01');
      const { id: sourceId } = await pay(tx, at, 200_000n);
      expect((await differences(tx, at, '2026-05-06')).differenceCount).toBe(0);
      await bill(tx, at, '2026-06-01');
      await tx.$executeRaw`
        INSERT INTO payment_allocations (tenant_id, payment_id, invoice_id, amount_paisa)
        SELECT p.tenant_id, p.id, i.id, 7 FROM payments p, invoices i WHERE i.invoice_no = 'INV-0002'`;
      const { differences: list } = await differences(tx, at, '2026-05-07');
      expect(list).toContainEqual({
        ...{ kind: 'payment_parts', sourceId, label: 'REC-0001' },
        ...{ expectedPaisa: 200_000, actualPaisa: 200_007 },
      });
      expect(list).toContainEqual(expect.objectContaining({ kind: 'payment_ledger', sourceId }));
    });
  });

  it('finds a wrong status and an advance that the ledger does not know', async () => {
    await inClassroom(async (tx, at) => {
      const { tenantId, studentId } = at;
      await bill(tx, at, '2026-05-01');
      await tx.$executeRaw`UPDATE invoices SET status = 'paid'`;
      await bill(tx, at, '2026-06-01');
      const invoice = await tx.invoice.findFirst({ where: { tenantId, invoiceNo: 'INV-0002' } });
      await tx.advanceEntry.create({
        data: { tenantId, studentId, invoiceId: invoice!.id, amountPaisa: -9n },
      });
      const { differences: list } = await differences(tx, at, '2026-06-02');
      expect(list).toMatchObject([
        { kind: 'invoice_balance', label: 'INV-0001', expectedPaisa: 500_000, actualPaisa: 0 },
        { kind: 'invoice_ledger', label: 'INV-0002', expectedPaisa: 9, actualPaisa: 0 },
      ]);
    });
  });

  it('never looks at another institute', async () => {
    await inClassroom(async (tx, at) => {
      await pay(tx, at, 5_000n);
      const { paymentsPaisa } = await differences(tx, at, '2026-05-06');
      expect(paymentsPaisa).toBe(5_000n);
    });
  });
});

describe('refunds', () => {
  it('count the ones that wait', async () => {
    await inClassroom(async (tx, at) => {
      const { tenantId, branchId, userId: requestedBy } = at;
      const payment = await pay(tx, at, 1_000n);
      const data = { tenantId, branchId, paymentId: payment.id, requestedBy, reason: 'Test' };
      await tx.refund.create({ data: { ...data, amountPaisa: 300n } });
      await giveBack(tx, at, payment, 200n);
      expect(await refundableOf(tx, payment)).toBe(500n);
    });
  });

  it('fit together for every amount, to the last paisa', async () => {
    await inClassroom(async (tx, at) => {
      await bill(tx, at, '2026-05-01');
      await bill(tx, at, '2026-06-01');
      const payment = await pay(tx, at, 1_000_003n);
      await bill(tx, at, '2026-07-01');
      for (const amount of [1n, 2n, 333_333n, 500_001n, 166_666n]) {
        await giveBack(tx, at, payment, amount);
        await atTheEnd(tx);
      }
      expect(await refundableOf(tx, payment)).toBe(0n);
      const invoices = await tx.invoice.findMany({ where: { tenantId: at.tenantId } });
      expect(invoices.map(({ status }) => status)).toEqual(['unpaid', 'unpaid', 'unpaid']);
      expect((await differences(tx, at, '2026-07-02')).differenceCount).toBe(0);
    });
  });
});
