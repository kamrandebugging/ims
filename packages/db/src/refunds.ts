import type { Prisma } from './generated/prisma/client.js';
import { advanceOf } from './invoices.js';
import { entriesOf, type LedgerLine, postEntries } from './ledger.js';
import { addOutboxEvent } from './outbox.js';
import { lockStudents, reopenInvoice } from './payments.js';

type Transaction = Prisma.TransactionClient;
type PaymentRow = Prisma.PaymentGetPayload<object>;

/**
 * Locks everybody whose money a payment holds, so that two refunds, or a refund and a new
 * payment, wait for each other.
 */
export async function lockPayment(tx: Transaction, payment: PaymentRow): Promise<void> {
  const { tenantId, id: paymentId, studentId } = payment;
  const parts = await tx.paymentAllocation.findMany({ where: { tenantId, paymentId } });
  const invoices = await tx.invoice.findMany({
    where: { tenantId, id: { in: parts.map(({ invoiceId }) => invoiceId) } },
  });
  const enrollments = await tx.enrollment.findMany({
    where: { tenantId, id: { in: invoices.map(({ enrollmentId }) => enrollmentId) } },
  });
  await lockStudents(tx, [
    ...new Set([studentId, ...enrollments.map((enrollment) => enrollment.studentId)]),
  ]);
}

/** What can still be asked for: the payment without its refunds, also the ones that wait. */
export async function refundableOf(tx: Transaction, payment: PaymentRow): Promise<bigint> {
  const refunds = await tx.refund.findMany({
    where: {
      tenantId: payment.tenantId,
      paymentId: payment.id,
      status: { in: ['pending', 'approved'] },
    },
  });
  return refunds.reduce((left, { amountPaisa }) => left - amountPaisa, payment.amountPaisa);
}

const sumBy = (rows: { invoiceId: string | null; amountPaisa: bigint }[]) => {
  const sums = new Map<string, bigint>();
  for (const { invoiceId, amountPaisa } of rows) {
    if (invoiceId) sums.set(invoiceId, (sums.get(invoiceId) ?? 0n) + amountPaisa);
  }
  return sums;
};
const least = (...amounts: bigint[]) => amounts.reduce((a, b) => (a < b ? a : b));

/**
 * Takes the money of an approved refund back from where the payment put it, with entries on
 * the other side. Nothing that exists is changed. It comes first from the advance that is not
 * used, then from the newest invoices of the payment, and last from later invoices that used
 * the advance. Those invoices are open again. Call lockPayment first.
 */
export async function payBack(
  tx: Transaction,
  refund: { id: string; amountPaisa: bigint },
  payment: PaymentRow,
): Promise<void> {
  const { tenantId, branchId, studentId, id: paymentId } = payment;
  const { id: refundId } = refund;
  let left = refund.amountPaisa;

  const own = await tx.advanceEntry.findMany({ where: { tenantId, paymentId } });
  const brought = own.reduce((sum, { amountPaisa }) => sum + amountPaisa, 0n);
  const unused = least(left, brought, await advanceOf(tx, tenantId, studentId));
  left -= unused;

  const parts = sumBy(await tx.paymentAllocation.findMany({ where: { tenantId, paymentId } }));
  let fees = 0n;
  const reopened: string[] = [];
  for (const invoice of await newestFirst(tx, tenantId, parts)) {
    const amount = least(left, parts.get(invoice.id)!);
    if (amount <= 0n) continue;
    left -= amount;
    fees += amount;
    reopened.push(invoice.id);
    await tx.paymentAllocation.create({
      data: { tenantId, paymentId, invoiceId: invoice.id, refundId, amountPaisa: -amount },
    });
  }

  // The rest was used by later invoices. They give it back to the advance first.
  const used = least(left, brought - unused);
  if (used > 0n) {
    const entries = await tx.advanceEntry.findMany({
      where: { tenantId, studentId, invoiceId: { not: null } },
    });
    const taken = sumBy(entries);
    for (const invoice of await newestFirst(tx, tenantId, taken)) {
      const amount = least(left, -taken.get(invoice.id)!);
      if (amount <= 0n) continue;
      left -= amount;
      reopened.push(invoice.id);
      await tx.advanceEntry.create({
        data: { tenantId, studentId, invoiceId: invoice.id, refundId, amountPaisa: amount },
      });
      const original = await entriesOf(tx, tenantId, { invoiceId: invoice.id });
      await postEntries(tx, tenantId, invoice.branchId, { refundId }, [
        { account: 'fees', side: 'debit', amountPaisa: amount, reversesId: original.fees ?? null },
        {
          account: 'advance',
          side: 'credit',
          amountPaisa: amount,
          reversesId: original.advance ?? null,
        },
      ]);
    }
  }
  // Only possible when the records are wrong. Nothing of this refund is saved then.
  if (left !== 0n) throw new Error('The parts of the payment are less than the refund.');

  const advance = unused + used;
  if (advance > 0n) {
    await tx.advanceEntry.create({
      data: { tenantId, studentId, paymentId, refundId, amountPaisa: -advance },
    });
  }
  const original = await entriesOf(tx, tenantId, { paymentId });
  const lines: LedgerLine[] = [
    { account: 'fees', side: 'debit', amountPaisa: fees, reversesId: original.fees ?? null },
    {
      account: 'advance',
      side: 'debit',
      amountPaisa: advance,
      reversesId: original.advance ?? null,
    },
    {
      account: 'cash',
      side: 'credit',
      amountPaisa: refund.amountPaisa,
      reversesId: original.cash ?? null,
    },
  ];
  await postEntries(tx, tenantId, branchId, { refundId }, lines);
  for (const invoiceId of new Set(reopened)) await reopenInvoice(tx, tenantId, invoiceId);
  // Teacher and partner shares of this money are taken back by whoever calculates them.
  await addOutboxEvent(tx, {
    queue: 'payments',
    type: 'payment.refunded',
    tenantId,
    payload: { paymentId, refundId },
  });
}

async function newestFirst(tx: Transaction, tenantId: string, amounts: Map<string, bigint>) {
  const rows = await tx.invoice.findMany({ where: { tenantId, id: { in: [...amounts.keys()] } } });
  return rows.sort((a, b) => b.dueDate.getTime() - a.dueDate.getTime() || (a.id < b.id ? 1 : -1));
}
