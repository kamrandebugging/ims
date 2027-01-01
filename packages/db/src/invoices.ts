import { addDays, dayOf } from '@ims/contracts';
import { recordAudit } from './audit.js';
import { discountsOn, lockEnrollment } from './discounts.js';
import { feeOn } from './fees.js';
import type { Prisma } from './generated/prisma/client.js';
import { lateFeeTerms } from './late-fees.js';
import { postEntries } from './ledger.js';

type Transaction = Prisma.TransactionClient;
type EnrollmentRow = Prisma.EnrollmentGetPayload<object>;
type Settings = Prisma.TenantSettingsGetPayload<object>;

/** The first day of the month of a day. An invoice is for one such month. */
export const monthOf = (day: string): string => `${day.slice(0, 7)}-01`;
export const monthBefore = (period: string): string => monthOf(addDays(period, -1));
const lastDayOf = (period: string): string => addDays(monthOf(addDays(period, 31)), -1);

/** When a day begins in Pakistan, which has no summer time. */
export const dayStart = (day: string): Date => new Date(`${day}T00:00:00+05:00`);

/** A part of an amount in percent, rounded to the nearest paisa. */
const share = (amount: bigint, percent: number): bigint => (amount * BigInt(percent) + 50n) / 100n;

/** One line of a new invoice. In paisa, and below zero for a discount. */
export interface InvoiceLine {
  kind: string;
  amountPaisa: bigint;
  /** The part of the fee that is charged for joining late in the month. */
  percent?: number;
  discountId?: string;
  installmentId?: string;
}

/**
 * The last day to pay. An invoice that is made after the due day of its month, for example
 * for somebody who joined on the 20th, gets as many days as the others have.
 */
export function dueDateOf(
  { invoiceDay, dueDay }: Pick<Settings, 'invoiceDay' | 'dueDay'>,
  period: string,
  day: string,
): string {
  const due = addDays(period, dueDay - 1);
  return day <= due ? due : addDays(day, dueDay - invoiceDay);
}

/** The part of a monthly fee for the month in which somebody joins. */
export function joiningPercent(
  rule: Pick<Settings, 'fullFeeUntilDay' | 'lateJoinPercent'>,
  joined: string,
  period: string,
): number {
  const late = monthOf(joined) === period && Number(joined.slice(8)) > rule.fullFeeUntilDay;
  return late ? rule.lateJoinPercent : 100;
}

/**
 * What one part of a split fee takes of a discount on the whole fee. The parts of all
 * installments together are exactly the discount.
 */
export const discountOfPart = (
  discount: bigint,
  { before, amount, total }: { before: bigint; amount: bigint; total: bigint },
): bigint => (discount * (before + amount)) / total - (discount * before) / total;

/**
 * The lines of the invoice of one enrolment for one month, by the rules of its first day in
 * that month. An institute that set its first price later uses the rules of today. Null when
 * there is no price at all.
 */
export async function invoiceLines(
  tx: Transaction,
  enrollment: EnrollmentRow,
  settings: Settings,
  { period, day }: { period: string; day: string },
): Promise<InvoiceLine[] | null> {
  const { tenantId, id: enrollmentId } = enrollment;
  const started = dayOf(enrollment.startedOn);
  let rulesOf = started > period ? started : period;
  let fee = await feeOn(tx, tenantId, enrollment, rulesOf);
  if (!fee && monthOf(day) === period) {
    rulesOf = day;
    fee = await feeOn(tx, tenantId, enrollment, day);
  }
  if (!fee) return null;

  // A transfer opens a new enrolment, but the student goes on. Nothing is charged twice.
  const chain = await withEarlier(tx, enrollment);
  const charged = await chargedBefore(tx, tenantId, chain);
  const discounts = await discountsOn(tx, tenantId, enrollmentId, fee.feePaisa, rulesOf);
  const lines: InvoiceLine[] = [];
  /** A fee with its discounts, which never take more than the fee. */
  const add = (line: InvoiceLine, reduce: (discount: bigint) => bigint) => {
    if (line.amountPaisa === 0n) return;
    lines.push(line);
    let left = line.amountPaisa;
    for (const { id: discountId, amountPaisa } of discounts) {
      const wanted = reduce(amountPaisa);
      const amount = wanted < left ? wanted : left;
      left -= amount;
      if (amount > 0n) lines.push({ kind: 'discount', amountPaisa: -amount, discountId });
    }
  };

  const fees = charged.filter(({ kind }) => kind === 'fee');
  if (fee.frequency === 'monthly') {
    if (!fees.some((one) => one.period === period)) {
      const percent = joiningPercent(settings, dayOf(chain.at(-1)!.startedOn), period);
      const amountPaisa = share(fee.feePaisa, percent);
      add({ kind: 'fee', amountPaisa, ...(percent < 100 && { percent }) }, (discount) =>
        share(discount, percent),
      );
    }
  } else {
    const parts = await tx.installment.findMany({ where: { tenantId, enrollmentId } });
    parts.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
    const total = parts.reduce((sum, { amountPaisa }) => sum + amountPaisa, 0n);
    let before = 0n;
    for (const { id: installmentId, dueDate, amountPaisa } of parts) {
      const part = { before, amount: amountPaisa, total };
      before += amountPaisa;
      if (dayOf(dueDate) > lastDayOf(period)) break;
      if (fees.some((one) => one.installmentId === installmentId)) continue;
      add({ kind: 'fee', amountPaisa, installmentId }, (discount) =>
        discountOfPart(discount, part),
      );
    }
    // Charged once, however many months the course takes.
    if (parts.length === 0 && fees.length === 0) {
      add({ kind: 'fee', amountPaisa: fee.feePaisa }, (discount) => discount);
    }
  }
  for (const { kind, amountPaisa } of fee.items) {
    if (!charged.some((one) => one.kind === kind)) lines.push({ kind, amountPaisa });
  }
  return lines;
}

/** This enrolment and the ones it was transferred from, the oldest last. */
async function withEarlier(tx: Transaction, enrollment: EnrollmentRow): Promise<EnrollmentRow[]> {
  const { tenantId } = enrollment;
  const chain = [enrollment];
  for (let id = enrollment.previousId; id; id = chain.at(-1)!.previousId) {
    chain.push((await tx.enrollment.findFirst({ where: { tenantId, id } }))!);
  }
  return chain;
}

/** What the invoices of these enrolments charge already. Cancelled ones do not count. */
async function chargedBefore(tx: Transaction, tenantId: string, chain: EnrollmentRow[]) {
  const invoices = await tx.invoice.findMany({
    where: { tenantId, enrollmentId: { in: chain.map(({ id }) => id) } },
  });
  const valid = new Map(
    invoices
      .filter(({ status }) => status !== 'cancelled')
      .map(({ id, period }) => [id, dayOf(period)]),
  );
  const items = await tx.invoiceItem.findMany({
    where: { tenantId, invoiceId: { in: [...valid.keys()] } },
  });
  return items.map(({ kind, installmentId, invoiceId }) => ({
    kind,
    installmentId,
    period: valid.get(invoiceId)!,
  }));
}

export type InvoiceResult =
  | { outcome: 'created'; invoiceId: string }
  /** exists: made before. no_plan: no price. nothing_due: all is charged already. */
  | { outcome: 'exists' | 'no_plan' | 'nothing_due' };

/**
 * Makes the invoice of one enrolment for one month, with its lines, and pays it from the
 * advance balance of the student. Calling it again, also at the same moment, makes nothing.
 * Use one transaction for each enrolment, so that a failure stops no other.
 */
export async function createInvoice(
  tx: Transaction,
  tenantId: string,
  enrollmentId: string,
  { period, day, jobId }: { period: string; day: string; jobId?: string },
): Promise<InvoiceResult> {
  await lockEnrollment(tx, enrollmentId);
  const month = new Date(period);
  const existing = await tx.invoice.findFirst({
    where: { tenantId, enrollmentId, period: month },
  });
  if (existing) return { outcome: 'exists' };
  const enrollment = (await tx.enrollment.findFirst({ where: { tenantId, id: enrollmentId } }))!;
  const settings = (await tx.tenantSettings.findFirst({ where: { tenantId } }))!;
  const lines = await invoiceLines(tx, enrollment, settings, { period, day });
  if (!lines) return { outcome: 'no_plan' };
  if (lines.length === 0) return { outcome: 'nothing_due' };

  const batch = (await tx.batch.findFirst({ where: { tenantId, id: enrollment.batchId } }))!;
  const dueDate = dueDateOf(settings, period, day);
  const totalPaisa = lines.reduce((sum, { amountPaisa }) => sum + amountPaisa, 0n);
  const { studentId } = enrollment;
  const advance = settings.applyAdvance ? await advanceOf(tx, tenantId, studentId) : 0n;
  const usedPaisa = advance < totalPaisa ? advance : totalPaisa;
  const status = usedPaisa === totalPaisa ? 'paid' : usedPaisa > 0n ? 'partial' : 'unpaid';
  const { id: invoiceId, invoiceNo } = await tx.invoice.create({
    data: {
      tenantId,
      // The branch of now. It stays when the student moves.
      branchId: batch.branchId,
      enrollmentId,
      invoiceNo: await nextInvoiceNo(tx, tenantId),
      period: month,
      dueDate: new Date(dueDate),
      status,
      jobId: jobId ?? null,
      ...lateFeeTerms(settings, dueDate),
    },
  });
  await tx.invoiceItem.createMany({
    data: lines.map((line) => ({ tenantId, invoiceId, ...line })),
  });
  if (usedPaisa > 0n) {
    await tx.advanceEntry.create({
      data: { tenantId, studentId, invoiceId, amountPaisa: -usedPaisa },
    });
    await postEntries(tx, tenantId, batch.branchId, { invoiceId }, [
      { account: 'advance', side: 'debit', amountPaisa: usedPaisa },
      { account: 'fees', side: 'credit', amountPaisa: usedPaisa },
    ]);
  }
  const parts = lines.flatMap(({ installmentId }) => installmentId ?? []);
  if (status === 'paid' && parts.length > 0) {
    await tx.installment.updateMany({
      where: { tenantId, id: { in: parts } },
      data: { paidAt: new Date() },
    });
  }
  await recordAudit(tx, {
    tenantId,
    actor: { type: 'worker' },
    action: 'invoice.create',
    recordType: 'invoice',
    recordId: invoiceId,
    after: {
      invoiceNo,
      enrollmentId,
      period,
      totalPaisa: Number(totalPaisa),
      advanceUsedPaisa: Number(usedPaisa),
    },
  });
  return { outcome: 'created', invoiceId };
}

/**
 * The money of a student that no invoice has used. The student stays locked until the
 * transaction ends, so two invoices never use the same money.
 */
export async function advanceOf(
  tx: Transaction,
  tenantId: string,
  studentId: string,
): Promise<bigint> {
  await tx.$queryRaw`SELECT 1 FROM students WHERE id = ${studentId}::uuid FOR NO KEY UPDATE`;
  const entries = await tx.advanceEntry.findMany({ where: { tenantId, studentId } });
  return entries.reduce((sum, { amountPaisa }) => sum + amountPaisa, 0n);
}

/** For example INV-0001. Like the student numbers, it never comes twice and has no gaps. */
async function nextInvoiceNo(tx: Transaction, tenantId: string): Promise<string> {
  const { lastInvoiceNo } = await tx.tenantSettings.update({
    where: { tenantId },
    data: { lastInvoiceNo: { increment: 1 } },
    select: { lastInvoiceNo: true },
  });
  return `INV-${String(lastInvoiceNo).padStart(4, '0')}`;
}

/** Which enrolments a run looks at. */
export interface BillingRun {
  period: string;
  day: string;
  /** Only enrolments added before this moment. Everybody without it. */
  addedBefore?: Date;
  branchId?: string;
}

/**
 * The enrolments that still need an invoice for a month. For the month of today: everybody
 * who is in a running batch. For the month before: those who joined in it after its last
 * run, for example on the 31st, and were added in that month.
 */
export async function findUnbilled(
  tx: Transaction,
  tenantId: string,
  { period, day, addedBefore, branchId }: BillingRun,
): Promise<string[]> {
  const now = monthOf(day) === period;
  const found = await tx.enrollment.findMany({
    where: {
      tenantId,
      startedOn: now
        ? { lte: new Date(day) }
        : { gte: new Date(period), lte: new Date(lastDayOf(period)) },
      // Not last month for students whom a new institute adds today with their real dates.
      createdAt: now
        ? { ...(addedBefore && { lt: addedBefore }) }
        : { gte: dayStart(period), lt: dayStart(monthOf(day)) },
      // Who has left since then still owes the month of joining.
      OR: [
        { status: 'active' },
        ...(now ? [] : [{ endedOn: { gt: new Date(lastDayOf(period)) } }]),
      ],
      student: { deletedAt: null, ...(now && { status: 'active' }) },
      batch: {
        ...(branchId && { branchId }),
        ...(now && { status: 'active' }),
        academicSession: { endDate: { gte: new Date(period) } },
      },
      invoices: { none: { period: new Date(period) } },
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return found.map(({ id }) => id);
}
