import type { Prisma } from '@ims/db';

/** The students of a list who have approved leave on a day. */
export async function studentsOnLeave(
  tx: Prisma.TransactionClient,
  tenantId: string,
  date: Date,
  studentIds: string[],
): Promise<Set<string>> {
  const found = await tx.leaveRequest.findMany({
    where: {
      tenantId,
      status: 'approved',
      studentId: { in: studentIds },
      fromDate: { lte: date },
      toDate: { gte: date },
    },
  });
  return new Set(found.map(({ studentId }) => studentId));
}
