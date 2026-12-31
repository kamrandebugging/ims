import {
  canGrant,
  type Grant,
  type RoleBase,
  type Staff,
  STAFF_ROLES,
  type StaffBranches,
  staffSchema,
} from '@ims/contracts';
import type { MembershipRole, Prisma } from '@ims/db';
import { assertCanGiveBranches } from '../access/branch-scope.js';
import { cannotGrant } from '../access/errors.js';
import { notFound } from '../auth/errors.js';
import type { RequestAccess } from '../session/principal.js';
import { ownerBranches } from './errors.js';

type Transaction = Prisma.TransactionClient;

const isStaff = (role: RoleBase) => (STAFF_ROLES as readonly string[]).includes(role);

/** How a role is stored. A built-in role is known by its kind alone. */
export interface StoredRole {
  role: MembershipRole;
  roleId: string | null;
}

/** The chosen role, when this person may give it. Nobody gives more than they have. */
export async function roleToGive(
  tx: Transaction,
  tenantId: string,
  giver: RequestAccess,
  roleId: string,
): Promise<StoredRole> {
  const role = await tx.role.findFirst({
    where: { tenantId, id: roleId },
    include: { permissions: true },
  });
  if (!role || !isStaff(role.base)) throw notFound();
  const within = role.permissions.every((grant) => canGrant(giver.permissions, grant as Grant));
  if (!within || (role.base === 'owner' && giver.role !== 'owner')) throw cannotGrant();
  return { role: role.base, roleId: role.isSystem ? null : role.id };
}

/** Refuses branches that are wider than the giver's own, or not of this institute. */
export async function checkBranches(
  tx: Transaction,
  tenantId: string,
  giver: RequestAccess,
  role: MembershipRole,
  wanted: StaffBranches,
): Promise<void> {
  if (role === 'owner' && !wanted.allBranches) throw ownerBranches();
  assertCanGiveBranches(giver, wanted);
  const found = await tx.branch.findMany({ where: { tenantId, id: { in: wanted.branchIds } } });
  if (found.length !== wanted.branchIds.length) throw notFound();
}

/** What a membership and an invitation have in common. */
export interface StaffRow extends StoredRole {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  status: Staff['status'];
  allBranches: boolean;
  branches: { branchId: string }[];
  expiresAt?: Date;
}

/** An invitation that was neither accepted nor cancelled. */
export const OPEN = { acceptedAt: null, cancelledAt: null };
export const invited = <T extends object>(row: T) => ({ ...row, status: 'invited' as const });

/** The answer for some rows, with the names of their roles. */
export async function shownStaff(
  tx: Transaction,
  tenantId: string,
  rows: StaffRow[],
): Promise<Staff[]> {
  const roles = await tx.role.findMany({ where: { tenantId } });
  return rows.map(({ expiresAt, branches, ...row }) => {
    const role = roles.find((r) =>
      row.roleId ? r.id === row.roleId : r.isSystem && r.base === row.role,
    )!;
    return staffSchema.parse({
      ...row,
      roleId: role.id,
      roleName: role.name,
      allBranches: row.role === 'owner' || row.allBranches,
      branchIds: branches.map(({ branchId }) => branchId),
      invitationExpiresAt: expiresAt?.toISOString() ?? null,
    });
  });
}
