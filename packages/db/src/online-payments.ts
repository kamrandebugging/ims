import { today } from '@ims/contracts';
import { recordAudit } from './audit.js';
import type { Prisma } from './generated/prisma/client.js';
import { addOutboxEvent } from './outbox.js';
import { lockStudents, openInvoices, savePayment, sharePayment } from './payments.js';

type Transaction = Prisma.TransactionClient;

/** What a gateway said when our server asked it. Never what a browser or callback claims. */
export interface GatewayAnswer {
  reference: string;
  status: 'pending' | 'paid' | 'failed' | 'expired';
  transactionId: string | null;
  amountPaisa: bigint;
}

/**
 * unchanged: known already. other_payment: money came a second time for a paid attempt, and a
 * person has to look at it. unknown: there is no such attempt in this institute.
 */
export type Settled =
  'paid' | 'failed' | 'expired' | 'waiting' | 'unchanged' | 'other_payment' | 'unknown';

/**
 * Saves an attempt before the gateway is called, together with the job that asks the gateway
 * later. So no payment is lost, also when this process stops or no callback comes.
 */
export async function createAttempt(
  tx: Transaction,
  attempt: {
    tenantId: string;
    invoiceId: string;
    merchantAccountId: string;
    provider: string;
    reference: string;
    /** What is left of the invoice, from the database. */
    amountPaisa: bigint;
    expiresAt: Date;
  },
): Promise<void> {
  await tx.paymentAttempt.create({ data: attempt });
  await addOutboxEvent(tx, {
    queue: 'payments',
    type: 'payment.check',
    tenantId: attempt.tenantId,
    payload: { reference: attempt.reference },
  });
}

/**
 * Brings an attempt to what the gateway says. This is the only way that an online payment is
 * saved, and it saves each one once. Too little leaves the invoice partly open. Too much goes
 * to the advance of the student.
 */
export async function settleAttempt(
  tx: Transaction,
  tenantId: string,
  { reference, status, transactionId, amountPaisa }: GatewayAnswer,
): Promise<Settled> {
  const where = { tenantId, reference };
  const found = await tx.paymentAttempt.findFirst({ where });
  if (!found) return 'unknown';
  const { invoiceId } = found;
  const invoice = (await tx.invoice.findFirst({ where: { tenantId, id: invoiceId } }))!;
  const enrollment = (await tx.enrollment.findFirst({
    where: { tenantId, id: invoice.enrollmentId },
  }))!;
  const student = (await tx.student.findFirst({ where: { tenantId, id: enrollment.studentId } }))!;
  await lockStudents(tx, [student.id]);
  // Somebody else may have settled it while this waited for the lock.
  const attempt = (await tx.paymentAttempt.findFirst({ where }))!;

  if (attempt.status === 'paid') {
    const same = status !== 'paid' || transactionId === attempt.providerTxnId;
    return same ? 'unchanged' : 'other_payment';
  }
  if (status === 'pending') return 'waiting';
  const finishedAt = new Date();
  if (status !== 'paid') {
    if (attempt.finishedAt) return 'unchanged';
    await tx.paymentAttempt.updateMany({ where, data: { status, finishedAt } });
    return status;
  }

  if (!transactionId || amountPaisa <= 0n) throw new Error('The answer is not complete.');
  const open = await openInvoices(tx, tenantId, [student.id]);
  const payment = await savePayment(
    tx,
    {
      tenantId,
      branchId: student.branchId,
      studentId: student.id,
      provider: attempt.provider,
      providerTxnId: transactionId,
      amountPaisa,
      paidOn: today(),
    },
    sharePayment(
      amountPaisa,
      open.filter(({ id }) => id === invoiceId),
    ),
  );
  await tx.paymentAttempt.updateMany({
    where,
    data: { status, finishedAt, paymentId: payment.id, providerTxnId: transactionId },
  });
  await recordAudit(tx, {
    tenantId,
    actor: { type: 'worker' },
    action: 'payment.receive_online',
    recordType: 'payment',
    recordId: payment.id,
    after: { receiptNo: payment.receiptNo, provider: attempt.provider, reference, amountPaisa },
  });
  return 'paid';
}
