import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type Prisma, type PrismaClient } from '../src/index.js';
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
});
