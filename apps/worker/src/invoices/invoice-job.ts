import { Logger } from '@nestjs/common';
import { dayOf, type InvoiceJobResult, jobSchema, type Message } from '@ims/contracts';
import {
  addOutboxEvent,
  createInvoice,
  findUnbilled,
  INVOICE_JOB,
  type Prisma,
  type PrismaClient,
  runsOf,
  withInstitute,
} from '@ims/db';
import { seal } from '@ims/server';
import { UnrecoverableError } from 'bullmq';
import { z } from 'zod';
import { instituteProcessor } from '../queue/institute-processor.js';

type Transaction = Prisma.TransactionClient;

const payloadSchema = z.object({ jobId: z.uuid() });
/** The progress on the screen moves after so many enrolments. */
const STEP = 25;

/**
 * Makes the invoices of one institute. Each has its own transaction, so one that fails stops
 * no other. A job that runs again finds only what is still missing.
 */
export const invoiceProcessor = (db: PrismaClient, key: Buffer) =>
  instituteProcessor(db, async (queued) => {
    const { tenantId, type, payload } = queued.data;
    const run: typeof queued.run = (work) => queued.run(work);
    const parsed = payloadSchema.safeParse(payload);
    if (type !== INVOICE_JOB || !parsed.success) {
      throw new UnrecoverableError('This job is not known here.');
    }
    const { jobId } = parsed.data;
    const where = { tenantId, id: jobId };
    const found = await run(async (tx) => {
      await tx.job.updateMany({
        where: { ...where, status: { not: 'done' } },
        data: { status: 'running' },
      });
      const job = await tx.job.findFirst({ where: { ...where, status: 'running' } });
      const settings = await tx.tenantSettings.findFirst({ where: { tenantId } });
      return job?.day && settings ? { job, day: dayOf(job.day), settings } : null;
    });
    if (!found) return;
    const { job, day, settings } = found;
    const runs = runsOf(settings, {
      day,
      byPerson: job.createdBy !== null,
      branchId: job.branchId,
    });

    const todo: { enrollmentId: string; period: string }[] = [];
    for (const { period, ...one } of runs) {
      const ids = await run((tx) => findUnbilled(tx, tenantId, { period, ...one }));
      todo.push(...ids.map((enrollmentId) => ({ enrollmentId, period })));
    }
    const progress = (done: number) =>
      run((tx) => tx.job.updateMany({ where, data: { done, total: todo.length } }));
    const count = { created: 0, exists: 0, no_plan: 0, nothing_due: 0, failed: 0 };
    await progress(0);
    for (const [i, { enrollmentId, period }] of todo.entries()) {
      try {
        const { outcome } = await run(async (tx) => {
          const made = await createInvoice(tx, tenantId, enrollmentId, { period, day, jobId });
          if (made.outcome === 'created') await tellGuardian(tx, tenantId, made.invoiceId, key);
          return made;
        });
        count[outcome] += 1;
      } catch (error) {
        count.failed += 1;
        // The message of the database can repeat data, so only its kind is logged.
        new Logger('Invoices').error(`No invoice for ${enrollmentId}: ${(error as Error).name}`);
      }
      if ((i + 1) % STEP === 0) await progress(i + 1);
    }

    await run(async (tx) => {
      const periods = runs.map(({ period }) => new Date(period));
      const all = {
        tenantId,
        period: { in: periods },
        ...(job.branchId && { branchId: job.branchId }),
      };
      // Counted from the invoices, so an earlier try of this job counts too.
      const created = await tx.invoice.count({ where: { tenantId, jobId } });
      const result: InvoiceJobResult = {
        created,
        skipped: {
          alreadyThere: (await tx.invoice.count({ where: all })) - created,
          withoutPlan: count.no_plan,
          nothingDue: count.nothing_due,
        },
        failed: count.failed,
      };
      await tx.job.updateMany({
        where,
        data: {
          result,
          // Both, because another run of this job can have stored a smaller total.
          done: todo.length,
          total: todo.length,
          status: count.failed > 0 ? 'failed' : 'done',
          finishedAt: new Date(),
        },
      });
    });
    // The queue tries the missing ones again.
    if (count.failed > 0) throw new Error(`${count.failed} invoices could not be made.`);
  });

/** A job that stopped without a result is shown as failed, and can be started again. */
export async function invoicesGivenUp(db: PrismaClient, data: unknown): Promise<void> {
  const job = jobSchema.safeParse(data).data;
  const id = payloadSchema.safeParse(job?.payload).data?.jobId;
  if (!job || !id) return;
  const { tenantId } = job;
  await withInstitute(db, tenantId, (tx) =>
    tx.job.updateMany({
      where: { tenantId, id, status: { in: ['waiting', 'running'] } },
      data: { status: 'failed' },
    }),
  );
}

/** Tells the main guardian about a new invoice, like every message only with consent. */
async function tellGuardian(
  tx: Transaction,
  tenantId: string,
  invoiceId: string,
  key: Buffer,
): Promise<void> {
  const invoice = await tx.invoice.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id: invoiceId } },
    include: { items: true, advance: true, enrollment: { include: { student: true } } },
  });
  const { student } = invoice.enrollment;
  const link = await tx.studentGuardian.findFirst({
    where: { tenantId, studentId: student.id, isMain: true },
  });
  const guardian =
    link && (await tx.guardian.findFirst({ where: { tenantId, id: link.guardianId } }));
  if (!guardian?.whatsappConsentedAt) return;
  // What is still to pay. Entries of the advance that were used are below zero.
  const paisa = [...invoice.items, ...invoice.advance].reduce(
    (sum, one) => sum + one.amountPaisa,
    0n,
  );
  const message: Message = {
    to: { phone: guardian.phone },
    template: 'invoice_created',
    values: {
      studentName: student.name,
      invoiceNo: invoice.invoiceNo,
      month: dayOf(invoice.period).slice(0, 7),
      amount: `${paisa / 100n}.${String(paisa % 100n).padStart(2, '0')}`,
      dueDate: dayOf(invoice.dueDate),
    },
  };
  await addOutboxEvent(tx, {
    queue: 'messages',
    type: 'invoice.created',
    tenantId,
    payload: { sealed: seal(key, JSON.stringify(message)) },
  });
}
