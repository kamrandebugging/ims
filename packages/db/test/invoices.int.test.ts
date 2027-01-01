import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  advanceOf,
  createInvoice,
  createPrismaClient,
  findUnbilled,
  type Prisma,
  type PrismaClient,
  runsOf,
  startDailyInvoices,
  startInvoices,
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
      tenantId,
      courseId: at.courseId,
      frequency: 'monthly',
      amountPaisa: 500_000n,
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
const may = { period: '2026-05-01', day: '2026-05-01' };

describe('an invoice in the database', () => {
  it('equals its lines, and keeps them', async () => {
    await inClassroom(async (tx, at) => {
      const { tenantId, branchId, enrollmentId, userId } = at;
      const dates = { startsOn: date('2026-04-01'), endsOn: date('2027-03-31') };
      const decided = { status: 'approved', decidedBy: userId, decidedAt: new Date() };
      const { id: discountId } = await tx.discount.create({
        data: {
          ...{ tenantId, branchId, enrollmentId, requestedBy: userId, reason: 'Test' },
          ...dates,
          ...decided,
          kind: 'percent',
          percent: 20,
        },
      });
      expect(await createInvoice(tx, tenantId, enrollmentId, may)).toMatchObject({
        outcome: 'created',
      });
      const invoice = await tx.invoice.findFirstOrThrow({
        include: { items: { orderBy: { id: 'asc' } } },
      });
      expect(invoice).toMatchObject({ invoiceNo: 'INV-0001', branchId, status: 'unpaid' });
      expect(invoice.items).toMatchObject([
        { kind: 'fee', amountPaisa: 500_000n, discountId: null },
        { kind: 'discount', amountPaisa: -100_000n, discountId },
      ]);
      await refused(tx, 'UPDATE invoices SET invoice_no = 1', /permission denied/);
      await refused(tx, 'UPDATE invoice_items SET percent = 1', /permission denied/);
    });
  });

  it('uses an advance balance that only grows by new entries', async () => {
    await inClassroom(async (tx, { tenantId, studentId, enrollmentId }) => {
      await tx.advanceEntry.create({ data: { tenantId, studentId, amountPaisa: 700_000n } });
      await createInvoice(tx, tenantId, enrollmentId, may);
      await createInvoice(tx, tenantId, enrollmentId, { period: '2026-06-01', day: '2026-06-01' });
      const states = await tx.invoice.findMany({ orderBy: { period: 'asc' } });
      expect(states.map(({ status }) => status)).toEqual(['paid', 'partial']);
      expect(await advanceOf(tx, tenantId, studentId)).toBe(0n);
      await refused(tx, 'UPDATE advance_entries SET amount_paisa = 1', /permission denied/);
      await refused(tx, 'DELETE FROM advance_entries', /permission denied/);
      const values = (invoice: string, paisa: number) =>
        `INSERT INTO advance_entries (tenant_id, student_id, invoice_id, amount_paisa)
         VALUES ('${tenantId}', '${studentId}', ${invoice}, ${paisa})`;
      await refused(tx, values('NULL', 0), /advance_entries_amount_check/);
      await refused(tx, values(`'${states[0]!.id}'`, 5), /advance_entries_amount_check/);
    });
  });
});

describe('one invoice for each enrolment and month', () => {
  it('is a rule of the database', async () => {
    await inClassroom(async (tx, { tenantId, branchId, enrollmentId }) => {
      await createInvoice(tx, tenantId, enrollmentId, may);
      expect(await createInvoice(tx, tenantId, enrollmentId, may)).toEqual({ outcome: 'exists' });
      await refused(
        tx,
        `INSERT INTO invoices (tenant_id, branch_id, enrollment_id, invoice_no, period, due_date)
         VALUES ('${tenantId}', '${branchId}', '${enrollmentId}', 'X', '2026-05-01', '2026-05-10')`,
        /invoices_tenant_id_enrollment_id_period_key|already exists/,
      );
    });
  });

  it('holds when ten runs meet, and no number is lost', async () => {
    // Separate transactions need rows that stay, in an institute of their own.
    const tenantId = randomUUID();
    const at = await withInstitute(db, tenantId, async (tx) => {
      const made = await paying(tx, tenantId);
      const { studentId } = made;
      await tx.advanceEntry.create({ data: { tenantId, studentId, amountPaisa: 600_000n } });
      return made;
    });
    const months = ['2026-05-01', '2026-06-01'];
    const answers = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        withInstitute(
          db,
          tenantId,
          (tx) =>
            createInvoice(tx, tenantId, at.enrollmentId, {
              period: months[i % 2]!,
              day: months[1]!,
            }),
          { maxWait: 20_000, timeout: 20_000 },
        ),
      ),
    );
    expect(answers.filter(({ outcome }) => outcome === 'created')).toHaveLength(2);
    expect(answers.filter(({ outcome }) => outcome === 'exists')).toHaveLength(8);
    await withInstitute(db, tenantId, async (tx) => {
      const invoices = await tx.invoice.findMany({ orderBy: { invoiceNo: 'asc' } });
      expect(invoices.map(({ invoiceNo }) => invoiceNo)).toEqual(['INV-0001', 'INV-0002']);
      expect(invoices.map(({ status }) => status).sort()).toEqual(['paid', 'partial']);
      expect(await advanceOf(tx, tenantId, at.studentId)).toBe(0n);
    });
  });
});

describe('the enrolments that need an invoice', () => {
  it('are the active ones without one', async () => {
    await inClassroom(async (tx, at) => {
      const { tenantId, enrollmentId, batchId, studentId, branchId, sessionId } = at;
      const find = (more: object = {}) => findUnbilled(tx, tenantId, { ...may, ...more });
      const where = { tenantId };
      expect(await find()).toEqual([enrollmentId]);
      expect(await find({ branchId })).toEqual([enrollmentId]);
      expect(await find({ branchId: randomUUID() })).toEqual([]);
      expect(await find({ addedBefore: new Date(Date.now() - 60_000) })).toEqual([]);

      const without = async (work: () => Promise<unknown>, back: () => Promise<unknown>) => {
        await work();
        expect(await find()).toEqual([]);
        await back();
      };
      const batch = (status: string) =>
        tx.batch.updateMany({ where: { ...where, id: batchId }, data: { status } });
      const student = (status: string) =>
        tx.student.updateMany({ where: { ...where, id: studentId }, data: { status } });
      const starts = (day: string) =>
        tx.enrollment.updateMany({ where, data: { startedOn: date(day) } });
      const ends = (day: string) =>
        tx.academicSession.updateMany({
          where: { ...where, id: sessionId },
          data: { endDate: date(day) },
        });
      await without(
        () => batch('inactive'),
        () => batch('active'),
      );
      await without(
        () => student('left'),
        () => student('active'),
      );
      await without(
        () => starts('2026-05-02'),
        () => starts('2026-04-01'),
      );
      await without(
        () => ends('2026-04-30'),
        () => ends('2027-03-31'),
      );
      await createInvoice(tx, tenantId, enrollmentId, may);
      expect(await find()).toEqual([]);
    });
  });

  it('are in the month before only those who joined in it', async () => {
    await inClassroom(async (tx, { tenantId, enrollmentId }) => {
      const april = { period: '2026-04-01', day: '2026-05-01' };
      const set = (data: object) => tx.enrollment.updateMany({ where: { tenantId }, data });
      const found = () => findUnbilled(tx, tenantId, april);
      await set({ startedOn: date('2026-04-30') });
      // A new institute adds its students in May.
      expect(await found()).toEqual([]);
      await set({ createdAt: new Date('2026-04-30T18:59:59Z') });
      expect(await found()).toEqual([enrollmentId]);
      // Left after the month of joining, which is still owed.
      await set({ status: 'left', endedOn: date('2026-05-01') });
      expect(await found()).toEqual([enrollmentId]);
      await set({ endedOn: date('2026-04-30') });
      expect(await found()).toEqual([]);
      await set({ status: 'active', endedOn: null, startedOn: date('2026-03-31') });
      expect(await found()).toEqual([]);
    });
  });
});

describe('the job of a day', () => {
  const settings = { invoiceDay: 5 };
  const periods = (day: string, byPerson = false) =>
    runsOf(settings, { day, byPerson }).map(({ period }) => period);

  it('is for this month from the invoice day on', () => {
    expect(periods('2027-01-04')).toEqual(['2026-12-01']);
    expect(periods('2027-01-05')).toEqual(['2026-12-01', '2027-01-01']);
    expect(periods('2027-01-31')).toEqual(['2026-12-01', '2027-01-01']);
    expect(periods('2027-01-02', true)).toEqual(['2026-12-01', '2027-01-01']);
  });

  it('starts once, and only when somebody needs an invoice', async () => {
    const tenantId = randomUUID();
    await withInstitute(db, tenantId, async (tx) => {
      await paying(tx, tenantId);
      // Added long ago, and not today by the office.
      await tx.$executeRaw`UPDATE enrollments SET created_at = '2026-04-01'`;
    });
    const start = (day: string) =>
      withInstitute(db, tenantId, (tx) => startDailyInvoices(tx, tenantId, day));
    // Fees are off in the plan, or nobody has started yet.
    expect(await start('2026-03-01')).toBe(false);
    const answers = await Promise.all(Array.from({ length: 5 }, () => start('2026-05-01')));
    expect(answers.filter(Boolean)).toHaveLength(1);
    expect(await start('2026-05-02')).toBe(true);
    await withInstitute(db, tenantId, async (tx) => {
      expect(await tx.job.count()).toBe(2);
      const events = await tx.outboxEvent.findMany({ where: { type: 'invoice.generate' } });
      expect(events).toHaveLength(2);
      expect(events[0]).toMatchObject({ queue: 'scheduled', tenantId });
    });
  });

  it('is one for a person who taps twice', async () => {
    await inClassroom(async (tx, { tenantId, userId: createdBy, branchId }) => {
      const ask = (branch: string | null = null) =>
        startInvoices(tx, tenantId, { day: '2026-05-01', branchId: branch, createdBy });
      const first = await ask();
      expect(await ask()).toEqual({ jobId: first.jobId, isNew: false });
      expect((await ask(branchId)).isNew).toBe(true);
      await tx.job.updateMany({ where: { tenantId }, data: { status: 'done' } });
      expect((await ask()).isNew).toBe(true);
    });
  });
});
