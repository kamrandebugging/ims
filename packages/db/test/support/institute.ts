import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient, TenantType } from '../../src/index.js';

export const actAs = (tx: Prisma.TransactionClient, tenantId: string) =>
  tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;

/** Creates an institute. The transaction must be acting as its id. */
export const createInstitute = (
  tx: Prisma.TransactionClient,
  id: string,
  type: TenantType = 'academy',
) => tx.tenant.create({ data: { id, name: 'Test institute', slug: `test-${id}`, type } });

export const createBranch = (tx: Prisma.TransactionClient, tenantId: string) =>
  tx.branch.create({ data: { tenantId, name: 'Main branch' } });

/** A fake account. The address is unique and can never receive mail. */
export const createUser = (tx: Prisma.TransactionClient) =>
  tx.user.create({ data: { name: 'Test person', email: `${randomUUID()}@example.test` } });

const rollback = new Error('rollback');

/** Runs the work as one institute and keeps nothing, so no test leaves rows behind. */
export async function inRollback(
  db: PrismaClient,
  tenantId: string,
  work: (tx: Prisma.TransactionClient) => unknown,
): Promise<void> {
  await db
    .$transaction(
      async (tx) => {
        await actAs(tx, tenantId);
        await work(tx);
        throw rollback;
        // A busy computer needs more than the usual 5 seconds for so many rows.
      },
      { timeout: 20_000 },
    )
    .catch((error: unknown) => {
      if (error !== rollback) throw error;
    });
}
