import type { Prisma } from '@ims/db';
import { branchScope } from '../access/branch-scope.js';
import type { Principal, RequestAccess } from '../session/principal.js';

type Transaction = Prisma.TransactionClient;

/** The active batches that this person teaches. */
export async function ownBatches(
  tx: Transaction,
  { tenantId, userId }: Principal,
): Promise<string[]> {
  const member = await tx.membership.findFirst({ where: { tenantId, userId } });
  if (!member) return [];
  const teacherId = member.id;
  const batches = await tx.batch.findMany({ where: { tenantId, teacherId, status: 'active' } });
  return batches.map(({ id }) => id);
}

export async function studentsIn(tx: Transaction, tenantId: string, batchIds: string[]) {
  const found = await tx.enrollment.findMany({
    where: { tenantId, batchId: { in: batchIds }, status: 'active' },
  });
  return found.map(({ studentId }) => studentId);
}

/**
 * Which students somebody may see: in their branches, and with "own" only the ones they
 * teach or the children of a parent. Every read of students goes through here.
 */
export async function visibleStudents(
  tx: Transaction,
  principal: Principal,
  access: RequestAccess,
  askedBranch?: string,
): Promise<Prisma.StudentWhereInput> {
  const { tenantId, userId, role } = principal;
  if (access.scope === 'own' && role === 'parent') {
    const guardians = await tx.guardian.findMany({ where: { tenantId, userId } });
    const links = await tx.studentGuardian.findMany({
      where: { tenantId, guardianId: { in: guardians.map(({ id }) => id) } },
    });
    return { tenantId, deletedAt: null, id: { in: links.map(({ studentId }) => studentId) } };
  }
  const branchId = await branchScope(tx, access, askedBranch);
  const own =
    access.scope === 'own' && (await studentsIn(tx, tenantId, await ownBatches(tx, principal)));
  return {
    tenantId,
    deletedAt: null,
    ...(branchId && { branchId }),
    ...(own && { id: { in: own } }),
  };
}
