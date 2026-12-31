import type { Prisma } from '@ims/db';
import { branchScope } from '../access/branch-scope.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { ownBatches, visibleStudents } from '../students/own-students.js';

/**
 * Which batches somebody may see: in their branches, and with "own" only the ones they
 * teach or their children are in.
 */
export async function visibleBatches(
  tx: Prisma.TransactionClient,
  principal: Principal,
  access: RequestAccess,
  askedBranch?: string,
): Promise<Prisma.BatchWhereInput> {
  const { tenantId, role } = principal;
  if (access.scope === 'own' && role === 'parent') {
    const children = await tx.student.findMany({
      where: await visibleStudents(tx, principal, access),
      select: { id: true },
    });
    const enrolled = await tx.enrollment.findMany({
      where: { tenantId, status: 'active', studentId: { in: children.map(({ id }) => id) } },
    });
    return { tenantId, id: { in: enrolled.map(({ batchId }) => batchId) } };
  }
  const branchId = await branchScope(tx, access, askedBranch);
  const own = access.scope === 'own' && (await ownBatches(tx, principal));
  return { tenantId, ...(branchId && { branchId }), ...(own && { id: { in: own } }) };
}
