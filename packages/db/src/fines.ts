import type { Prisma } from './generated/prisma/client.js';
import { OPEN_INVOICE, remainingOf, settleInvoice } from './payments.js';

type Transaction = Prisma.TransactionClient;

export type FineResult =
  | { outcome: 'set'; beforePaisa: bigint }
  /** closed: paid or cancelled. below_paid: less than what is paid already. */
  | { outcome: 'closed' | 'below_paid' };

/**
 * Sets the fine of an unpaid invoice to an amount that the owner chose. Zero takes it away.
 * Nothing else adds a fine, however late the payment is. A change adds a line with the
 * difference, so the same amount twice adds nothing. Lock the student first (lockStudents).
 */
export async function setFine(
  tx: Transaction,
  tenantId: string,
  invoiceId: string,
  amountPaisa: bigint,
): Promise<FineResult> {
  await tx.$queryRaw`SELECT 1 FROM invoices WHERE id = ${invoiceId}::uuid FOR NO KEY UPDATE`;
  const open = await tx.invoice.findFirst({
    where: { tenantId, id: invoiceId, status: { in: OPEN_INVOICE } },
  });
  if (!open) return { outcome: 'closed' };
  const fines = await tx.invoiceItem.findMany({
    where: { tenantId, invoiceId, kind: 'late_fee' },
  });
  const beforePaisa = fines.reduce((sum, line) => sum + line.amountPaisa, 0n);
  const change = amountPaisa - beforePaisa;
  if (change === 0n) return { outcome: 'set', beforePaisa };
  const left = (await remainingOf(tx, tenantId, [invoiceId])).get(invoiceId)! + change;
  if (left < 0n) return { outcome: 'below_paid' };
  await tx.invoiceItem.create({
    data: { tenantId, invoiceId, kind: 'late_fee', amountPaisa: change },
  });
  // Without the fine, the payments of before can be the whole invoice.
  if (left === 0n) await settleInvoice(tx, tenantId, invoiceId, 0n);
  return { outcome: 'set', beforePaisa };
}
