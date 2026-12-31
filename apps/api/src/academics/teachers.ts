import type { Prisma } from '@ims/db';
import { teacherUnknown } from './errors.js';

/** Owners and admins of a small academy often teach too. */
const TEACHING_ROLES = ['teacher', 'admin', 'owner'] as const;

/** The names of staff, by the ids of their memberships. */
export async function namesOf(tx: Prisma.TransactionClient, tenantId: string, ids: string[]) {
  const members = await tx.membership.findMany({ where: { tenantId, id: { in: ids } } });
  const users = await tx.user.findMany({
    where: { id: { in: members.map(({ userId }) => userId) } },
    select: { id: true, name: true },
  });
  return members.map(({ id, userId }) => ({
    id,
    name: users.find((user) => user.id === userId)!.name,
  }));
}

/** Refuses somebody who does not teach in this branch. */
export async function assertTeaches(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
  branchId: string,
): Promise<void> {
  const member = await tx.membership.findFirst({
    where: { tenantId, id, status: 'active', role: { in: [...TEACHING_ROLES] } },
    include: { branches: true },
  });
  const works =
    member && (member.allBranches || member.branches.some((one) => one.branchId === branchId));
  if (!works) throw teacherUnknown();
}
