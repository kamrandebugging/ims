import type { Prisma } from '@ims/db';
import { notFound } from '../auth/errors.js';
import { cannotGrant, notPermitted } from './errors.js';

/**
 * The one place where the branch limit is applied, for every list, total, report, export
 * and direct link. No module writes its own.
 */
export interface BranchAccess {
  allBranches: boolean;
  branchIds: readonly string[];
}

export const canSee = (access: BranchAccess, branchId: string) =>
  access.allBranches || access.branchIds.includes(branchId);

/**
 * The condition for the branch column of a query:
 * `where: { branchId: await branchScope(tx, access, query.branch_id) }`.
 * Undefined means no limit. A branch outside the person's access is not found.
 */
export async function branchScope(
  tx: Prisma.TransactionClient,
  access: BranchAccess,
  asked?: string,
): Promise<{ in: string[] } | undefined> {
  if (asked === undefined) return access.allBranches ? undefined : { in: [...access.branchIds] };

  // Row-Level Security hides the branches of other institutes.
  const found =
    canSee(access, asked) &&
    (await tx.branch.findFirst({ where: { id: asked }, select: { id: true } }));
  if (!found) throw notFound();
  return { in: [asked] };
}

/** For a direct link: a record of another branch does not exist for this person. */
export function assertInBranch<T extends { branchId: string }>(
  access: BranchAccess,
  record: T | null,
): T {
  if (!record || !canSee(access, record.branchId)) throw notFound();
  return record;
}

/**
 * For what belongs to the whole institute: its settings, sessions and new branches. Someone
 * with selected branches would change it for the others too.
 */
export function assertAllBranches(access: BranchAccess): void {
  if (!access.allBranches) throw notPermitted();
}

/** Nobody can give wider branch access than their own. */
export function assertCanGiveBranches(giver: BranchAccess, wanted: BranchAccess): void {
  const within =
    giver.allBranches ||
    (!wanted.allBranches && wanted.branchIds.every((id) => giver.branchIds.includes(id)));
  if (!within) throw cannotGrant();
}

/** Someone with selected branches manages only the staff who work inside them. */
export function assertCanManage(manager: BranchAccess, staff: BranchAccess): void {
  const within =
    manager.allBranches ||
    (!staff.allBranches &&
      staff.branchIds.length > 0 &&
      staff.branchIds.every((id) => manager.branchIds.includes(id)));
  if (!within) throw notFound();
}
