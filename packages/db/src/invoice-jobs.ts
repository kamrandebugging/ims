import { addOutboxEvent } from './outbox.js';
import { findFeatures } from './features.js';
import type { Prisma } from './generated/prisma/client.js';
import { type BillingRun, dayStart, findUnbilled, monthBefore, monthOf } from './invoices.js';

type Transaction = Prisma.TransactionClient;

export const INVOICE_JOB = 'invoice.generate';

/**
 * The months that a run on this day makes invoices for. The month before comes first, for
 * those who joined after its last run. The month of today counts from the invoice day on, or
 * at once when a person asks for it.
 */
export function runsOf(
  { invoiceDay }: { invoiceDay: number },
  { day, byPerson, branchId }: { day: string; byPerson: boolean; branchId?: string | null },
): BillingRun[] {
  const period = monthOf(day);
  // The office has the day of the admission for discounts and installments. After that, the
  // first run of the next day makes the invoice.
  const base = {
    day,
    ...(!byPerson && { addedBefore: dayStart(day) }),
    ...(branchId && { branchId }),
  };
  return [
    { ...base, period: monthBefore(period) },
    ...(byPerson || Number(day.slice(8)) >= invoiceDay ? [{ ...base, period }] : []),
  ];
}

const tell = (tx: Transaction, tenantId: string, jobId: string) =>
  addOutboxEvent(tx, { queue: 'scheduled', type: INVOICE_JOB, tenantId, payload: { jobId } });

/**
 * Starts the job of a day when somebody needs an invoice. The database allows one for each
 * institute and day, so several workers can ask at once. Says if it started.
 */
export async function startDailyInvoices(
  tx: Transaction,
  tenantId: string,
  day: string,
): Promise<boolean> {
  const { features } = await findFeatures(tx, tenantId);
  if (!features.includes('fees')) return false;
  const settings = await tx.tenantSettings.findUniqueOrThrow({ where: { tenantId } });
  let total = 0;
  for (const run of runsOf(settings, { day, byPerson: false })) {
    total += (await findUnbilled(tx, tenantId, run)).length;
  }
  if (total === 0) return false;
  const [job] = await tx.job.createManyAndReturn({
    data: [{ tenantId, kind: INVOICE_JOB, day: new Date(day), total }],
    skipDuplicates: true,
  });
  if (!job) return false;
  await tell(tx, tenantId, job.id);
  return true;
}

/** Starts a job for a person. A second tap gives the job that is still at work. */
export async function startInvoices(
  tx: Transaction,
  tenantId: string,
  { day, branchId, createdBy }: { day: string; branchId: string | null; createdBy: string },
): Promise<{ jobId: string; isNew: boolean }> {
  const same = { tenantId, kind: INVOICE_JOB, day: new Date(day), branchId };
  const atWork = await tx.job.findFirst({
    where: { ...same, createdBy: { not: null }, status: { in: ['waiting', 'running'] } },
  });
  if (atWork) return { jobId: atWork.id, isNew: false };
  const { id: jobId } = await tx.job.create({ data: { ...same, createdBy, total: 0 } });
  await tell(tx, tenantId, jobId);
  return { jobId, isNew: true };
}
