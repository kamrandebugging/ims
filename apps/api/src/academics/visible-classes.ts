import type { Prisma } from '@ims/db';
import type { Principal, RequestAccess } from '../session/principal.js';
import { visibleBatches } from './visible-batches.js';

/**
 * Which classes somebody may see. With "own", a teacher sees the classes that they give,
 * and a parent the ones of the children's batches.
 */
export async function visibleClasses(
  tx: Prisma.TransactionClient,
  principal: Principal,
  access: RequestAccess,
  askedBranch?: string,
): Promise<Prisma.ClassSessionWhereInput> {
  const { tenantId, userId, role } = principal;
  if (access.scope === 'own' && role !== 'parent') {
    const member = await tx.membership.findFirst({ where: { tenantId, userId } });
    // Nobody has an empty id, so a person without a membership sees nothing.
    // A substitute sees the assigned class, and nothing else of that batch.
    const mine = member && [{ teacherId: member.id }, { substituteId: member.id }];
    return mine ? { tenantId, OR: mine } : { tenantId, id: { in: [] } };
  }
  const batches = await tx.batch.findMany({
    where: await visibleBatches(tx, principal, access, askedBranch),
    select: { id: true },
  });
  return { tenantId, batchId: { in: batches.map(({ id }) => id) } };
}

/** Changes to one class and its attendance wait for each other. */
export async function lockClass(tx: Prisma.TransactionClient, id: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM class_sessions WHERE id = ${id}::uuid FOR UPDATE`;
}
