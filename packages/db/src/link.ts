import type { PrismaClient } from './generated/prisma/client.js';

/**
 * The institute that sent an invitation link, before anybody is logged in. It reads as
 * ims_auth, which sees the row with this hash and nothing else.
 */
export async function findInvitingInstitute(
  db: PrismaClient,
  tokenHash: string,
): Promise<string | null> {
  return db.$transaction(async (tx) => {
    // Both end with the transaction.
    await tx.$executeRaw`SELECT set_config('app.link_hash', ${tokenHash}, true)`;
    await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
    const [found] = await tx.$queryRaw<{ tenantId: string }[]>`
      SELECT tenant_id AS "tenantId" FROM invitations WHERE token_hash = ${tokenHash}`;
    return found?.tenantId ?? null;
  });
}
