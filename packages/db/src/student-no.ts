import type { Prisma } from './generated/prisma/client.js';

/**
 * The next student number of the institute, for example A-0012. The row of the settings
 * stays locked until the transaction ends, so two approvals never get the same one, and a
 * transaction that fails gives its number back.
 */
export async function nextStudentNo(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<string> {
  const { studentNoPrefix, lastStudentNo } = await tx.tenantSettings.update({
    where: { tenantId },
    data: { lastStudentNo: { increment: 1 } },
    select: { studentNoPrefix: true, lastStudentNo: true },
  });
  return `${studentNoPrefix}-${String(lastStudentNo).padStart(4, '0')}`;
}
