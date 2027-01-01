import { dayOf } from '@ims/contracts';
import { addLateFee, OPEN_INVOICE } from './late-fees.js';
import { postEntries } from './ledger.js';
import { addOutboxEvent } from './outbox.js';
import type { Prisma } from './generated/prisma/client.js';

type Transaction = Prisma.TransactionClient;

/** An invoice that still has something to pay. In paisa. */
export interface OpenInvoice {
  id: string;
  invoiceNo: string;
  studentId: string;
  period: string;
  dueDate: string;
  status: string;
  remainingPaisa: bigint;
}

/**
 * Makes everything that moves the money of these students wait for each other until the
 * transaction ends. Take this lock before any other: first students, then invoices, then
 * the numbers in the settings.
 */
export async function lockStudents(tx: Transaction, studentIds: readonly string[]) {
  // In one order, so two payments for the same children never wait for each other for ever.
  for (const id of [...studentIds].sort()) {
    await tx.$queryRaw`SELECT 1 FROM students WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  }
}

/** What is still to pay of each invoice: its lines without the advance and the payments. */
export async function remainingOf(
  tx: Transaction,
  tenantId: string,
  invoiceIds: string[],
): Promise<Map<string, bigint>> {
  const where = { tenantId, invoiceId: { in: invoiceIds } };
  const items = await tx.invoiceItem.findMany({ where });
  const advance = await tx.advanceEntry.findMany({ where });
  const paid = await tx.paymentAllocation.findMany({ where });
  const left = new Map(invoiceIds.map((id) => [id, 0n]));
  const add = (id: string, paisa: bigint) => left.set(id, left.get(id)! + paisa);
  for (const { invoiceId, amountPaisa } of items) add(invoiceId, amountPaisa);
  // What an invoice used of the advance is below zero.
  for (const { invoiceId, amountPaisa } of advance) add(invoiceId!, amountPaisa);
  for (const { invoiceId, amountPaisa } of paid) add(invoiceId, -amountPaisa);
  return left;
}

/**
 * The unpaid invoices of some students, the oldest due date first. With a day, the late fee
 * that is due by then is added first, so nobody pays too little. Lock the students for that.
 */
export async function openInvoices(
  tx: Transaction,
  tenantId: string,
  studentIds: readonly string[],
  lateFeesUntil?: string,
): Promise<OpenInvoice[]> {
  const enrollments = await tx.enrollment.findMany({
    where: { tenantId, studentId: { in: [...studentIds] } },
  });
  const studentOf = new Map(enrollments.map(({ id, studentId }) => [id, studentId]));
  const rows = await tx.invoice.findMany({
    where: {
      tenantId,
      enrollmentId: { in: [...studentOf.keys()] },
      status: { in: OPEN_INVOICE },
    },
  });
  if (lateFeesUntil) {
    for (const { id } of [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      await addLateFee(tx, tenantId, id, lateFeesUntil);
    }
  }
  const left = await remainingOf(
    tx,
    tenantId,
    rows.map(({ id }) => id),
  );
  return rows
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || (a.id < b.id ? -1 : 1))
    .map(({ id, invoiceNo, enrollmentId, period, dueDate, status }) => ({
      id,
      invoiceNo,
      studentId: studentOf.get(enrollmentId)!,
      period: dayOf(period),
      dueDate: dayOf(dueDate),
      status,
      remainingPaisa: left.get(id)!,
    }));
}

export interface Shared {
  /** One for each open invoice, in the order of the list. Zero when nothing is left for it. */
  parts: { invoice: OpenInvoice; amountPaisa: bigint }[];
  /** More than everything that is owed. */
  advancePaisa: bigint;
}

/**
 * Shares an amount over the open invoices: first the ones that were chosen, in that order,
 * then the oldest. The parts and the advance are together exactly the amount.
 */
export function sharePayment(
  amountPaisa: bigint,
  open: readonly OpenInvoice[],
  chosen: readonly string[] = [],
): Shared {
  const first = chosen.flatMap((id) => open.find((one) => one.id === id) ?? []);
  const order = [...first, ...open.filter(({ id }) => !chosen.includes(id))];
  let left = amountPaisa;
  const parts = order.map((invoice) => {
    const part = left < invoice.remainingPaisa ? left : invoice.remainingPaisa;
    left -= part;
    return { invoice, amountPaisa: part };
  });
  return { parts, advancePaisa: left };
}

/**
 * Sets the status of an invoice from what is left to pay. A part of a split fee that is paid
 * in full can no longer be changed.
 */
export async function settleInvoice(
  tx: Transaction,
  tenantId: string,
  invoiceId: string,
  remainingPaisa: bigint,
): Promise<void> {
  const paid = remainingPaisa === 0n;
  await tx.invoice.updateMany({
    where: { tenantId, id: invoiceId },
    data: { status: paid ? 'paid' : 'partial' },
  });
  if (!paid) return;
  const fees = await tx.invoiceItem.findMany({ where: { tenantId, invoiceId, kind: 'fee' } });
  const parts = fees.flatMap(({ installmentId }) => installmentId ?? []);
  if (parts.length === 0) return;
  await tx.installment.updateMany({
    where: { tenantId, id: { in: parts }, paidAt: null },
    data: { paidAt: new Date() },
  });
}

/**
 * Sets the status of an invoice again after money was taken back from it. A part of a split
 * fee is then not paid any more.
 */
export async function reopenInvoice(
  tx: Transaction,
  tenantId: string,
  invoiceId: string,
): Promise<void> {
  const left = (await remainingOf(tx, tenantId, [invoiceId])).get(invoiceId)!;
  const items = await tx.invoiceItem.findMany({ where: { tenantId, invoiceId } });
  const total = items.reduce((sum, { amountPaisa }) => sum + amountPaisa, 0n);
  if (left === 0n) return;
  await tx.invoice.updateMany({
    where: { tenantId, id: invoiceId },
    data: { status: left === total ? 'unpaid' : 'partial' },
  });
  const parts = items.flatMap(({ installmentId }) => installmentId ?? []);
  await tx.installment.updateMany({
    where: { tenantId, id: { in: parts } },
    data: { paidAt: null },
  });
}

/**
 * Saves a payment with its receipt number, its parts and the advance, and asks the worker for
 * the PDF. Everything is saved or nothing. The students must be locked since the parts were
 * calculated. Give no amount that a browser has calculated.
 */
export async function savePayment(
  tx: Transaction,
  payment: {
    tenantId: string;
    branchId: string;
    studentId: string;
    provider: 'cash';
    amountPaisa: bigint;
    paidOn: string;
    receivedBy: string;
  },
  { parts, advancePaisa }: Shared,
) {
  const { tenantId, studentId, paidOn } = payment;
  const row = await tx.payment.create({
    data: {
      ...payment,
      paidOn: new Date(paidOn),
      receiptNo: await nextReceiptNo(tx, tenantId),
    },
  });
  const { id: paymentId } = row;
  for (const { invoice, amountPaisa } of parts) {
    if (amountPaisa === 0n) continue;
    await tx.paymentAllocation.create({
      data: { tenantId, paymentId, invoiceId: invoice.id, amountPaisa },
    });
    await settleInvoice(tx, tenantId, invoice.id, invoice.remainingPaisa - amountPaisa);
  }
  if (advancePaisa > 0n) {
    await tx.advanceEntry.create({
      data: { tenantId, studentId, paymentId, amountPaisa: advancePaisa },
    });
  }
  const fees = payment.amountPaisa - advancePaisa;
  await postEntries(tx, tenantId, payment.branchId, { paymentId }, [
    { account: 'cash', side: 'debit', amountPaisa: payment.amountPaisa },
    { account: 'fees', side: 'credit', amountPaisa: fees },
    { account: 'advance', side: 'credit', amountPaisa: advancePaisa },
  ]);
  await addOutboxEvent(tx, {
    queue: 'documents',
    type: 'receipt.create',
    tenantId,
    payload: { paymentId },
  });
  return row;
}

/** For example REC-0001. It never comes twice and has no gaps. */
async function nextReceiptNo(tx: Transaction, tenantId: string): Promise<string> {
  const { lastReceiptNo } = await tx.tenantSettings.update({
    where: { tenantId },
    data: { lastReceiptNo: { increment: 1 } },
    select: { lastReceiptNo: true },
  });
  return `REC-${String(lastReceiptNo).padStart(4, '0')}`;
}
