import type { Prisma } from '@ims/db';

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
