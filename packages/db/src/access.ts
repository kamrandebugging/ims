import { findFeatures, type InstituteFeatures } from './features.js';
import type { MembershipRole, PrismaClient } from './generated/prisma/client.js';
import { withInstitute } from './institute.js';

/** What one person may do in one institute, in which branches, and what it has switched on. */
export interface MembershipAccess {
  role: MembershipRole;
  permissions: { permission: string; scope: 'all' | 'own' }[];
  allBranches: boolean;
  branchIds: string[];
  institute: InstituteFeatures;
}

/**
 * Read on every request, so a change of role, branches or features applies on the next one.
 * Null when the person is not an active member.
 */
export async function findAccess(
  db: PrismaClient,
  userId: string,
  tenantId: string,
): Promise<MembershipAccess | null> {
  return withInstitute(db, tenantId, async (tx) => {
    const membership = await tx.membership.findFirst({
      where: { tenantId, userId, status: 'active' },
      select: {
        role: true,
        roleId: true,
        allBranches: true,
        branches: { select: { branchId: true } },
      },
    });
    if (!membership) return null;

    // Without a role of its own, a membership has the built-in role of its kind.
    const role = await tx.role.findFirst({
      where: membership.roleId
        ? { tenantId, id: membership.roleId }
        : { tenantId, base: membership.role, isSystem: true },
      select: { permissions: { select: { permission: true, scope: true } } },
    });
    return {
      role: membership.role,
      permissions: (role?.permissions ?? []) as MembershipAccess['permissions'],
      // Owners always have every branch.
      allBranches: membership.role === 'owner' || membership.allBranches,
      branchIds: membership.branches.map(({ branchId }) => branchId),
      institute: await findFeatures(tx, tenantId),
    };
  });
}
