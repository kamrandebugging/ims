import { type InvoiceJobResult, jobSchema, messageSchema, today } from '@ims/contracts';
import {
  createPrismaClient,
  monthOf,
  type PrismaClient,
  startDailyInvoices,
  withInstitute,
} from '@ims/db';
import { deriveKey, open } from '@ims/server';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readEnv } from '../src/env.js';
import { invoiceProcessor } from '../src/invoices/invoice-job.js';
import { InvoiceWorker } from '../src/invoices/invoice.worker.js';
import { JobPublisher } from '../src/queue/job-publisher.js';

const env = readEnv();
// Its own database number, so the test never touches the jobs of a running app.
const redis = new Redis(env.QUEUE_REDIS_URL, { maxRetriesPerRequest: null, db: 12 });
const queue = new Queue('scheduled', { connection: redis });
const publisher = new JobPublisher(redis);
const key = deriveKey(env.MESSAGE_SECRET, 'message');
let db: PrismaClient;
let worker: InvoiceWorker;

beforeAll(async () => {
  db = createPrismaClient(env.DATABASE_URL);
  await redis.flushdb();
  worker = new InvoiceWorker(db, redis, env);
  worker.onApplicationBootstrap();
});

afterAll(async () => {
  await worker.beforeApplicationShutdown();
  await publisher.onModuleDestroy();
  await queue.close();
  redis.disconnect();
  await db.$disconnect();
});

const date = (day: string) => new Date(day);
const at = (time: string) => new Date(time);

interface Child {
  startedOn: string;
  /** When the office added the enrolment. Long ago without it. */
  addedAt?: string;
  ended?: { status: 'left' | 'transferred'; on: string };
  /** In a course without a fee plan. */
  free?: boolean;
  consent?: boolean;
}

/** An institute whose students pay Rs 5,000 each month. Gives the ids of the enrolments. */
async function institute(children: Child[], settings: object = {}) {
  const tenantId = randomUUID();
  const enrollments = await withInstitute(
    db,
    tenantId,
    async (tx) => {
      await tx.tenant.create({
        data: { id: tenantId, name: 'Test institute', slug: `test-${tenantId}`, type: 'school' },
      });
      await tx.tenantSettings.updateMany({ where: { tenantId }, data: settings });
      const { id: branchId } = await tx.branch.create({ data: { tenantId, name: 'Main' } });
      const { id: createdBy } = await tx.user.create({
        data: { name: 'Test Owner', email: `${randomUUID()}@example.test` },
      });
      const { id: academicSessionId } = await tx.academicSession.create({
        data: {
          tenantId,
          name: 'Long',
          startDate: date('2026-01-01'),
          endDate: date('2029-12-31'),
        },
      });
      const batch = async (name: string) => {
        const course = await tx.course.create({ data: { tenantId, name } });
        const where = { tenantId, branchId, courseId: course.id, academicSessionId };
        const { id } = await tx.batch.create({
          data: { ...where, kind: 'section', name, capacity: 900 },
        });
        return { id, courseId: course.id };
      };
      const [paid, free] = [await batch('Paid'), await batch('Free')];
      await tx.feePlan.create({
        data: {
          ...{ tenantId, courseId: paid.courseId, frequency: 'monthly', createdBy },
          amountPaisa: 500_000n,
          startsOn: date('2026-01-01'),
        },
      });
      const made: string[] = [];
      for (const [i, child] of children.entries()) {
        const student = await tx.student.create({
          data: {
            ...{ tenantId, branchId, studentNo: `A-${i}`, name: `Child ${i}` },
            dateOfBirth: date('2015-01-01'),
          },
        });
        const guardian = await tx.guardian.create({
          data: {
            ...{ tenantId, name: 'Parent', phone: `+92000${String(i).padStart(7, '0')}` },
            whatsappConsentedAt: child.consent ? new Date() : null,
          },
        });
        await tx.studentGuardian.create({
          data: {
            ...{ tenantId, studentId: student.id, guardianId: guardian.id },
            relation: 'father',
            isMain: true,
          },
        });
        const { id } = await tx.enrollment.create({
          data: {
            ...{ tenantId, studentId: student.id, batchId: child.free ? free.id : paid.id },
            startedOn: date(child.startedOn),
            createdAt: at(child.addedAt ?? `${child.startedOn}T06:00:00Z`),
            ...(child.ended && { status: child.ended.status, endedOn: date(child.ended.on) }),
          },
        });
        made.push(id);
      }
      return made;
    },
    { timeout: 60_000 },
  );
  return { tenantId, enrollments };
}

/** Starts the job of a day, as the planner does, and gives the job of the queue. */
async function start(tenantId: string, day: string) {
  return withInstitute(db, tenantId, async (tx) => {
    if (!(await startDailyInvoices(tx, tenantId, day))) return null;
    const { id, type, payload } = await tx.outboxEvent.findFirstOrThrow({
      where: { tenantId, type: 'invoice.generate' },
      orderBy: { id: 'desc' },
    });
    return jobSchema.parse({ eventId: id, tenantId, type, payload });
  });
}
/** Runs the day to its end. */
async function runDay(tenantId: string, day: string): Promise<void> {
  const data = await start(tenantId, day);
  if (data) await invoiceProcessor(db, key)({ data });
}
const invoicesOf = (tenantId: string) =>
  withInstitute(db, tenantId, async (tx) => {
    const rows = await tx.invoice.findMany({
      include: { items: true },
      orderBy: [{ period: 'asc' }, { enrollmentId: 'asc' }],
    });
    return rows.map(({ enrollmentId, period, dueDate, items }) => ({
      enrollmentId,
      month: period.toISOString().slice(0, 7),
      dueDate: dueDate.toISOString().slice(0, 10),
      total: items.reduce((sum, { amountPaisa }) => sum + Number(amountPaisa), 0),
    }));
  });
const jobsOf = (tenantId: string) =>
  withInstitute(db, tenantId, (tx) => tx.job.findMany({ orderBy: { id: 'asc' } }));
const resultOf = async (tenantId: string) =>
  (await jobsOf(tenantId)).at(-1)!.result as InvoiceJobResult | null;

describe('the invoices of a month', () => {
  it('are made once by the queue, and the parents with consent are told', async () => {
    const children: Child[] = Array.from({ length: 30 }, (_, i) => ({
      startedOn: '2026-03-01',
      consent: i < 2,
      free: i === 29,
    }));
    const { tenantId } = await institute(children);
    const data = await start(tenantId, '2026-05-01');
    await publisher.publish('scheduled', data!);
    await vi.waitFor(
      async () => expect((await jobsOf(tenantId))[0]).toMatchObject({ status: 'done' }),
      { timeout: 30_000, interval: 200 },
    );
    expect(await resultOf(tenantId)).toEqual({
      created: 29,
      skipped: { alreadyThere: 0, withoutPlan: 1, nothingDue: 0 },
      failed: 0,
    });
    const messages = await withInstitute(db, tenantId, (tx) =>
      tx.outboxEvent.findMany({ where: { tenantId, type: 'invoice.created' } }),
    );
    expect(messages).toHaveLength(2);
    const { sealed } = messages[0]!.payload as { sealed: string };
    expect(messageSchema.parse(JSON.parse(open(key, sealed)))).toMatchObject({
      template: 'invoice_created',
      values: { month: '2026-05', amount: '5000.00', dueDate: '2026-05-10' },
    });
  }, 60_000);

  it('are never doubled when two jobs run at the same time and again', async () => {
    const { tenantId, enrollments } = await institute(
      Array.from({ length: 20 }, () => ({ startedOn: '2026-03-01' })),
    );
    const data = (await start(tenantId, '2026-05-01'))!;
    // The database allows one job a day.
    expect(await start(tenantId, '2026-05-01')).toBeNull();
    const second = (await start(tenantId, '2026-05-02'))!;
    const process = invoiceProcessor(db, key);
    await Promise.all([process({ data }), process({ data }), process({ data: second })]);
    await process({ data });
    const made = await invoicesOf(tenantId);
    expect(made.map(({ enrollmentId }) => enrollmentId)).toEqual([...enrollments].sort());
    const results = (await jobsOf(tenantId)).map(({ result }) => result as InvoiceJobResult);
    expect(results.reduce((sum, { created }) => sum + created, 0)).toBe(20);
    expect(results.map(({ created, skipped }) => created + skipped.alreadyThere)).toEqual([20, 20]);
  }, 60_000);

  it('go on after a failure, and the other students are not stopped', async () => {
    const { tenantId, enrollments } = await institute(
      Array.from({ length: 3 }, () => ({ startedOn: '2026-03-01' })),
    );
    const data = (await start(tenantId, '2026-05-01'))!;
    let broken = true;
    /** The second enrolment cannot be locked. */
    const failing = new Proxy(db, {
      get: (target, name) =>
        name !== '$transaction'
          ? (Reflect.get(target, name) as unknown)
          : (work: (tx: object) => unknown, options: object) =>
              target.$transaction(
                (tx) =>
                  work(
                    new Proxy(tx, {
                      get: (inner, field) =>
                        field !== '$queryRaw'
                          ? (Reflect.get(inner, field) as unknown)
                          : (sql: TemplateStringsArray, ...values: unknown[]) =>
                              broken && values[0] === enrollments[1]
                                ? Promise.reject(new Error('lost'))
                                : inner.$queryRaw(sql, ...values),
                    }),
                  ) as Promise<unknown>,
                options,
              ),
    });
    const process = invoiceProcessor(failing, key);
    await expect(process({ data })).rejects.toThrow('1 invoices could not be made.');
    expect(await invoicesOf(tenantId)).toHaveLength(2);
    expect((await jobsOf(tenantId))[0]).toMatchObject({ status: 'failed' });
    expect(await resultOf(tenantId)).toMatchObject({ created: 2, failed: 1 });
    broken = false;
    await process({ data });
    expect(await invoicesOf(tenantId)).toHaveLength(3);
    expect(await resultOf(tenantId)).toMatchObject({ created: 3, failed: 0 });
  }, 60_000);
});

describe('the dates of the invoices', () => {
  it('are right in months of 28, 29, 30 and 31 days and over the year', async () => {
    const { tenantId } = await institute([{ startedOn: '2026-11-01' }], { dueDay: 28 });
    const days = ['2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28', '2028-02-29'];
    for (const day of days) await runDay(tenantId, day);
    expect(await invoicesOf(tenantId)).toMatchObject([
      // Made after the due day, so the time to pay counts from the day it was made.
      { month: '2026-11', dueDate: '2026-12-27', total: 500_000 },
      { month: '2026-12', dueDate: '2027-01-27', total: 500_000 },
      { month: '2027-01', dueDate: '2027-02-27', total: 500_000 },
      { month: '2027-02', dueDate: '2027-02-28', total: 500_000 },
      { month: '2028-02', dueDate: '2028-03-27', total: 500_000 },
    ]);
  }, 60_000);

  it('charge somebody who joined on the last day for that month too', async () => {
    const { tenantId, enrollments } = await institute([
      { startedOn: '2027-01-31', addedAt: '2027-01-31T18:30:00Z' },
      { startedOn: '2027-01-15', addedAt: '2027-01-15T06:00:00Z' },
    ]);
    const [last, middle] = enrollments;
    await runDay(tenantId, '2027-01-16');
    await runDay(tenantId, '2027-01-31');
    expect(await invoicesOf(tenantId)).toMatchObject([{ enrollmentId: middle, total: 500_000 }]);
    await runDay(tenantId, '2027-02-01');
    const made = (await invoicesOf(tenantId)).filter((one) => one.enrollmentId === last);
    expect(made).toMatchObject([
      { month: '2027-01', dueDate: '2027-02-10', total: 250_000 },
      { month: '2027-02', dueDate: '2027-02-10', total: 500_000 },
    ]);
  }, 60_000);

  it('follow a student who leaves or moves near the end of a month', async () => {
    const { tenantId, enrollments } = await institute([
      { startedOn: '2027-01-01', ended: { status: 'left', on: '2027-01-31' } },
      // Joined on the 30th and left on the 1st: half of January, and nothing of February.
      { startedOn: '2027-01-30', ended: { status: 'left', on: '2027-02-01' } },
      { startedOn: '2027-01-02' },
    ]);
    await runDay(tenantId, '2027-02-01');
    expect(await invoicesOf(tenantId)).toMatchObject([
      ...[
        { enrollmentId: enrollments[1], month: '2027-01', total: 250_000 },
        { enrollmentId: enrollments[2], month: '2027-01', total: 500_000 },
      ].sort((a, b) => a.enrollmentId!.localeCompare(b.enrollmentId!)),
      { enrollmentId: enrollments[2], month: '2027-02', total: 500_000 },
    ]);
  }, 60_000);

  it('wait for the day of the institute', async () => {
    const { tenantId } = await institute([{ startedOn: '2026-12-01' }], { invoiceDay: 5 });
    await runDay(tenantId, '2026-12-31');
    await runDay(tenantId, '2027-01-04');
    expect(await invoicesOf(tenantId)).toHaveLength(1);
    await runDay(tenantId, '2027-01-05');
    expect(await invoicesOf(tenantId)).toMatchObject([{ month: '2026-12' }, { month: '2027-01' }]);
  }, 60_000);

  it('follow midnight in Pakistan, not in UTC', () => {
    const month = (time: string) => monthOf(today(at(time)));
    expect(month('2026-12-31T18:59:59Z')).toBe('2026-12-01');
    expect(month('2026-12-31T19:00:00Z')).toBe('2027-01-01');
    expect(month('2027-01-31T23:59:59Z')).toBe('2027-02-01');
    expect(month('2028-02-29T18:59:59Z')).toBe('2028-02-01');
  });
});
