import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addLateFee,
  createPrismaClient,
  feeOn,
  findLateInvoices,
  lateFeeTerms,
  type Prisma,
  type PrismaClient,
  withInstitute,
} from '../src/index.js';
import { createBranch, createInstitute, createUser, inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

/** An institute with one student in one batch. */
async function classroom(tx: Prisma.TransactionClient, tenantId: string) {
  await createInstitute(tx, tenantId);
  const { id: branchId } = await createBranch(tx, tenantId);
  const { id: userId } = await createUser(tx);
  const { id: courseId } = await tx.course.create({ data: { tenantId, name: 'Physics' } });
  const dates = { startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31') };
  const session = await tx.academicSession.create({ data: { tenantId, name: 'Now', ...dates } });
  const batch = await tx.batch.create({
    data: {
      tenantId,
      branchId,
      courseId,
      academicSessionId: session.id,
      kind: 'batch',
      name: 'Morning',
      capacity: 30,
    },
  });
  const student = await tx.student.create({
    data: { tenantId, branchId, studentNo: 'A-1', name: 'Ali', dateOfBirth: dates.startDate },
  });
  const enrollment = await tx.enrollment.create({
    data: { tenantId, studentId: student.id, batchId: batch.id, startedOn: dates.startDate },
  });
  return { tenantId, branchId, userId, courseId, batchId: batch.id, enrollmentId: enrollment.id };
}
type Classroom = Awaited<ReturnType<typeof classroom>>;

const inClassroom = (work: (tx: Prisma.TransactionClient, at: Classroom) => unknown) => {
  const tenantId = randomUUID();
  return inRollback(db, tenantId, async (tx) => work(tx, await classroom(tx, tenantId)));
};

/** Each refused statement in its own savepoint, so that the transaction goes on. */
async function refused(tx: Prisma.TransactionClient, statement: string, why: RegExp) {
  await tx.$executeRawUnsafe('SAVEPOINT attempt');
  await expect(tx.$executeRawUnsafe(statement)).rejects.toThrow(why);
  await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT attempt');
}

/** An invoice of Rs 5,000 for May that is due on the 10th, by the settings of now. */
async function invoice(
  tx: Prisma.TransactionClient,
  { tenantId, branchId, enrollmentId }: Classroom,
  status = 'unpaid',
) {
  const settings = await tx.tenantSettings.findUniqueOrThrow({ where: { tenantId } });
  const { id } = await tx.invoice.create({
    data: {
      tenantId,
      branchId,
      enrollmentId,
      status,
      period: new Date('2026-05-01'),
      dueDate: new Date('2026-05-10'),
      ...lateFeeTerms(settings, '2026-05-10'),
    },
  });
  await tx.invoiceItem.create({
    data: { tenantId, invoiceId: id, kind: 'fee', amountPaisa: 500_000n },
  });
  return id;
}
const setLateFee = (tx: Prisma.TransactionClient, tenantId: string, paisa: bigint | null) =>
  tx.tenantSettings.update({ where: { tenantId }, data: { lateFeePaisa: paisa } });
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

describe('a late fee', () => {
  it('is added once, on the 16th for an invoice that is due on the 10th', async () => {
    await inClassroom(async (tx, at) => {
      const { tenantId } = at;
      await setLateFee(tx, tenantId, 20_000n);
      const id = await invoice(tx, at);
      // A later change is for new invoices.
      await setLateFee(tx, tenantId, 90_000n);
      for (const day of ['2026-05-10', '2026-05-11', '2026-05-15']) {
        expect(await findLateInvoices(tx, tenantId, day)).toEqual([]);
        expect(await addLateFee(tx, tenantId, id, day)).toBe(false);
      }
      expect(await findLateInvoices(tx, tenantId, '2026-05-16')).toEqual([id]);
      expect(await addLateFee(tx, tenantId, id, '2026-05-16')).toBe(true);
      // The worker again, and a payment link that is opened later.
      expect(await findLateInvoices(tx, tenantId, '2026-05-17')).toEqual([]);
      expect(await addLateFee(tx, tenantId, id, '2026-06-20')).toBe(false);
      const lines = [
        ['fee', 500_000n],
        ['late_fee', 20_000n],
      ];
      expect(await linesOf(tx, id)).toEqual(lines);
      await refused(
        tx,
        `INSERT INTO invoice_items (tenant_id, invoice_id, kind, amount_paisa)
         VALUES ('${tenantId}', '${id}', 'late_fee', 5)`,
        /invoice_items_one_late_fee|already exists/,
      );
      expect(await tx.auditLog.findMany({ where: { recordId: id } })).toMatchObject([
        { action: 'invoice.add_late_fee', actorType: 'worker' },
      ]);
    });
  });

  it('is never added when the setting is off', async () => {
    await inClassroom(async (tx, at) => {
      // A new institute has no amount.
      const id = await invoice(tx, at);
      await setLateFee(tx, at.tenantId, 20_000n);
      expect(await findLateInvoices(tx, at.tenantId, '2030-01-01')).toEqual([]);
      expect(await addLateFee(tx, at.tenantId, id, '2030-01-01')).toBe(false);
      expect(await linesOf(tx, id)).toEqual([['fee', 500_000n]]);
    });
  });

  it('is for open invoices only', async () => {
    await inClassroom(async (tx, at) => {
      await setLateFee(tx, at.tenantId, 20_000n);
      const added: Record<string, boolean> = {};
      for (const status of ['unpaid', 'partial', 'overdue', 'paid', 'cancelled']) {
        const id = await invoice(tx, at, status);
        added[status] = await addLateFee(tx, at.tenantId, id, '2026-06-01');
      }
      expect(added).toEqual({
        unpaid: true,
        partial: true,
        overdue: true,
        paid: false,
        cancelled: false,
      });
    });
  });

  it('is added once when two callers meet', async () => {
    // Separate transactions need rows that stay, in an institute of their own.
    const tenantId = randomUUID();
    const id = await withInstitute(db, tenantId, async (tx) => {
      const at = await classroom(tx, tenantId);
      await setLateFee(tx, tenantId, 20_000n);
      return invoice(tx, at);
    });
    const answers = await Promise.all(
      Array.from({ length: 5 }, () =>
        withInstitute(db, tenantId, (tx) => addLateFee(tx, tenantId, id, '2026-05-16')),
      ),
    );
    expect(answers.filter(Boolean)).toHaveLength(1);
    expect(await withInstitute(db, tenantId, (tx) => linesOf(tx, id))).toHaveLength(2);
  });
});
