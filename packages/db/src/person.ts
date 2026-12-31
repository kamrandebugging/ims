import { jobSchema } from '@ims/contracts';
import type { MembershipRole, PrismaClient } from './generated/prisma/client.js';

export interface OwnMembership {
  tenantId: string;
  tenantName: string;
  role: MembershipRole;
}

/**
 * The institutes a person can work in. Used only by the login, before an institute is
 * chosen. It reads as ims_auth, which sees the rows of this one person and nothing else.
 */
export async function findOwnMemberships(
  db: PrismaClient,
  userId: string,
): Promise<OwnMembership[]> {
  const id = jobSchema.shape.tenantId.parse(userId);

  return db.$transaction(async (tx) => {
    // Both end with the transaction.
    await tx.$executeRaw`SELECT set_config('app.user_id', ${id}, true)`;
    await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
    return tx.$queryRaw<OwnMembership[]>`
      SELECT m.tenant_id AS "tenantId", t.name AS "tenantName", m.role::text AS role
      FROM memberships m
      JOIN tenants t ON t.id = m.tenant_id
      WHERE m.user_id = ${id}::uuid AND m.status = 'active' AND t.status = 'active'
      ORDER BY t.name, m.tenant_id`;
  });
}
