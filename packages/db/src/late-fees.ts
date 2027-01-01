import { addDays } from '@ims/contracts';
import { recordAudit } from './audit.js';
import type { Prisma } from './generated/prisma/client.js';

type Transaction = Prisma.TransactionClient;

/** The states of an invoice that still has something to pay. */
export const OPEN_INVOICE = ['unpaid', 'partial', 'overdue'];

/**
 * What a new invoice stores about its late fee. The fee counts after the due date and the
 * grace days, so due on the 10th with 5 grace days gives the 16th. Both are null while the
 * institute has no amount.
 */
export function lateFeeTerms(
  settings: { lateFeePaisa: bigint | null; graceDays: number },
  dueDate: string,
): { lateFeePaisa: bigint | null; lateFeeFrom: Date | null } {
  const { lateFeePaisa, graceDays } = settings;
  if (lateFeePaisa === null) return { lateFeePaisa: null, lateFeeFrom: null };
  return { lateFeePaisa, lateFeeFrom: new Date(addDays(dueDate, graceDays + 1)) };
}

/** Open invoices that need a late fee by this day and have none yet. */
export async function findLateInvoices(
  tx: Transaction,
  tenantId: string,
  day: string,
): Promise<string[]> {
  const late = await tx.invoice.findMany({
    where: {
      tenantId,
      status: { in: OPEN_INVOICE },
      lateFeeFrom: { lte: new Date(day) },
      items: { none: { kind: 'late_fee' } },
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return late.map(({ id }) => id);
}

/**
 * Adds the late fee to an invoice when its day has come, and says if it did. For the worker,
 * and for every place that shows the amount to pay. It never adds a second one.
 */
export async function addLateFee(
  tx: Transaction,
  tenantId: string,
  invoiceId: string,
  day: string,
): Promise<boolean> {
  // Two callers at the same moment wait for each other, and for a payment.
  await tx.$queryRaw`SELECT 1 FROM invoices WHERE id = ${invoiceId}::uuid FOR NO KEY UPDATE`;
  const invoice = await tx.invoice.findFirst({
    where: {
      tenantId,
      id: invoiceId,
      status: { in: OPEN_INVOICE },
      lateFeeFrom: { lte: new Date(day) },
      items: { none: { kind: 'late_fee' } },
    },
  });
  if (!invoice?.lateFeePaisa) return false;
  const { lateFeePaisa: amountPaisa } = invoice;
  await tx.invoiceItem.create({ data: { tenantId, invoiceId, kind: 'late_fee', amountPaisa } });
  await recordAudit(tx, {
    tenantId,
    actor: { type: 'worker' },
    action: 'invoice.add_late_fee',
    recordType: 'invoice',
    recordId: invoiceId,
    after: { lateFeePaisa: Number(amountPaisa), day },
  });
  return true;
}
