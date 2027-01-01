import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPrismaClient,
  feeOn,
  type Prisma,
  type PrismaClient,
  setFine,
  withInstitute,
} from '../src/index.js';
import { type Classroom, classroom, refused } from './support/classroom.js';
import { inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

const inClassroom = (work: (tx: Prisma.TransactionClient, at: Classroom) => unknown) => {
  const tenantId = randomUUID();
  return inRollback(db, tenantId, async (tx) => work(tx, await classroom(tx, tenantId)));
};

/** An invoice of Rs 5,000 for May that is due on the 10th. */
async function invoice(
  tx: Prisma.TransactionClient,
  { tenantId, branchId, enrollmentId }: Classroom,
  status = 'unpaid',
  period = '2026-05-01',
) {
  const { id } = await tx.invoice.create({
    data: {
      tenantId,
      branchId,
      enrollmentId,
      status,
      invoiceNo: randomUUID(),
      period: new Date(period),
      dueDate: new Date('2026-05-10'),
    },
  });
  await tx.invoiceItem.create({
    data: { tenantId, invoiceId: id, kind: 'fee', amountPaisa: 500_000n },
  });
  return id;
}
const linesOf = async (tx: Prisma.TransactionClient, invoiceId: string) =>
  (await tx.invoiceItem.findMany({ where: { invoiceId }, orderBy: { id: 'asc' } })).map(
    ({ kind, amountPaisa }) => [kind, amountPaisa],
  );

describe('fee rules in the database', () => {
  it('keep a fee plan as it was', async () => {
    await inClassroom(async (tx, { tenantId, courseId, userId: createdBy }) => {
      const plan = { tenantId, courseId, frequency: 'monthly', amountPaisa: 5n, createdBy };
      await tx.feePlan.create({ data: { ...plan, startsOn: new Date('2026-04-01') } });
      await refused(tx, 'UPDATE fee_plans SET amount_paisa = 1', /permission denied/);
      await refused(tx, 'DELETE FROM fee_plans', /permission denied/);
      await refused(tx, 'DELETE FROM fee_plan_items', /permission denied/);
    });
  });

  it('let only the decision about a discount be written later', async () => {
    await inClassroom(async (tx, { tenantId, branchId, enrollmentId, userId }) => {
      const dates = { startsOn: new Date('2026-04-01'), endsOn: new Date('2026-05-01') };
      const ids = { tenantId, branchId, enrollmentId, requestedBy: userId };
      await tx.discount.create({
        data: { ...ids, ...dates, kind: 'percent', percent: 10, reason: 'Test' },
      });
      await refused(tx, 'UPDATE discounts SET percent = 90', /permission denied/);
      await refused(tx, 'DELETE FROM discounts', /permission denied/);
      await refused(tx, `UPDATE discounts SET ends_on = '2026-05-02'`, /only end earlier/);
      await refused(tx, `UPDATE discounts SET ends_on = '2026-03-30'`, /discounts_dates_check/);
      await tx.$executeRawUnsafe(`UPDATE discounts SET ends_on = '2026-03-31'`);
      // An approval always names the person.
      await refused(tx, `UPDATE discounts SET status = 'approved'`, /discounts_decided_check/);
      const columns = `INSERT INTO discounts (tenant_id, branch_id, enrollment_id, requested_by,
        reason, starts_on, ends_on, kind, percent, amount_paisa)`;
      const row = `'${tenantId}', '${branchId}', '${enrollmentId}', '${userId}', 'Test'`;
      for (const [values, rule] of [
        [`'2026-04-01', '2026-05-01', 'percent', 101, NULL`, /discounts_kind_check/],
        [`'2026-04-01', '2026-05-01', 'percent', NULL, NULL`, /discounts_kind_check/],
        [`'2026-04-01', '2026-05-01', 'fixed', NULL, 0`, /discounts_kind_check/],
        [`'2026-04-01', '2026-03-01', 'percent', 10, NULL`, /discounts_dates_check/],
      ] as const) {
        await refused(tx, `${columns} VALUES (${row}, ${values})`, rule);
      }
    });
  });

  it('keep a paid installment as it was', async () => {
    await inClassroom(async (tx, { tenantId, enrollmentId }) => {
      const part = { tenantId, enrollmentId, amountPaisa: 100n };
      const [first, second] = [new Date('2026-05-01'), new Date('2026-06-01')];
      const paid = await tx.installment.create({ data: { ...part, dueDate: first } });
      await tx.installment.create({ data: { ...part, dueDate: second } });
      await tx.installment.update({ where: { id: paid.id }, data: { paidAt: new Date() } });
      await refused(tx, 'UPDATE installments SET amount_paisa = 1', /permission denied/);
      await refused(tx, 'DELETE FROM installments', /paid installment/);
      await tx.$executeRawUnsafe('DELETE FROM installments WHERE paid_at IS NULL');
      expect(await tx.installment.findMany()).toMatchObject([{ id: paid.id, amountPaisa: 100n }]);
      await refused(
        tx,
        `INSERT INTO installments (tenant_id, enrollment_id, due_date, amount_paisa)
         VALUES ('${tenantId}', '${enrollmentId}', '2026-05-01', 5)`,
        /installments_tenant_id_enrollment_id_due_date_key|already exists/,
      );
    });
  });

  it('leave an old invoice as it was when the fee changes', async () => {
    await inClassroom(async (tx, at) => {
      const { tenantId, courseId, userId: createdBy } = at;
      const plan = { tenantId, courseId, frequency: 'monthly', createdBy };
      const add = (amountPaisa: bigint, startsOn: string) =>
        tx.feePlan.create({ data: { ...plan, amountPaisa, startsOn: new Date(startsOn) } });
      await add(500_000n, '2026-04-01');
      const id = await invoice(tx, at);
      await add(600_000n, '2026-05-01');
      expect((await feeOn(tx, tenantId, at, '2026-05-01'))!.feePaisa).toBe(600_000n);
      expect(await linesOf(tx, id)).toEqual([['fee', 500_000n]]);
      await refused(tx, 'UPDATE invoice_items SET amount_paisa = 1', /permission denied/);
      await refused(tx, 'DELETE FROM invoice_items', /permission denied/);
      await refused(tx, 'UPDATE invoices SET late_fee_paisa = 1', /permission denied/);
      await refused(tx, 'DELETE FROM invoices', /permission denied/);
    });
  });
});

describe('a fine', () => {
  it('is what the owner set last, and its lines are only added', async () => {
    await inClassroom(async (tx, at) => {
      const { tenantId } = at;
      const id = await invoice(tx, at);
      const set = (paisa: bigint) => setFine(tx, tenantId, id, paisa);
      expect(await set(20_000n)).toEqual({ outcome: 'set', beforePaisa: 0n });
      expect(await set(20_000n)).toEqual({ outcome: 'set', beforePaisa: 20_000n });
      expect(await set(5_000n)).toEqual({ outcome: 'set', beforePaisa: 20_000n });
      expect(await set(0n)).toEqual({ outcome: 'set', beforePaisa: 5_000n });
      expect(await linesOf(tx, id)).toEqual([
        ['fee', 500_000n],
        ['late_fee', 20_000n],
        ['late_fee', -15_000n],
        ['late_fee', -5_000n],
      ]);
      for (const [kind, paisa] of [
        ['late_fee', 0],
        ['fee', -5],
        ['discount', 5],
      ]) {
        await refused(
          tx,
          `INSERT INTO invoice_items (tenant_id, invoice_id, kind, amount_paisa)
           VALUES ('${tenantId}', '${id}', '${kind}', ${paisa})`,
          /invoice_items_amount_check/,
        );
      }
    });
  });

  it('is for open invoices only', async () => {
    await inClassroom(async (tx, at) => {
      const outcomes: Record<string, string> = {};
      const all = ['unpaid', 'partial', 'overdue', 'paid', 'cancelled'];
      for (const [i, status] of all.entries()) {
        const id = await invoice(tx, at, status, `2026-0${i + 1}-01`);
        outcomes[status] = (await setFine(tx, at.tenantId, id, 20_000n)).outcome;
      }
      expect(outcomes).toEqual({
        ...{ unpaid: 'set', partial: 'set', overdue: 'set' },
        ...{ paid: 'closed', cancelled: 'closed' },
      });
    });
  });

  it('is set once when the button is pressed five times', async () => {
    // Separate transactions need rows that stay, in an institute of their own.
    const tenantId = randomUUID();
    const id = await withInstitute(db, tenantId, async (tx) =>
      invoice(tx, await classroom(tx, tenantId)),
    );
    const answers = await Promise.all(
      Array.from({ length: 5 }, () =>
        withInstitute(db, tenantId, (tx) => setFine(tx, tenantId, id, 20_000n)),
      ),
    );
    expect(answers.filter((one) => 'beforePaisa' in one && one.beforePaisa === 0n)).toHaveLength(1);
    expect(await withInstitute(db, tenantId, (tx) => linesOf(tx, id))).toHaveLength(2);
  });
});
