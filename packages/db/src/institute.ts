import { jobSchema } from '@ims/contracts';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';

/**
 * Makes changes to the setup of one institute wait for each other until the transaction
 * ends. For a rule over several rows, such as "one branch stays active".
 */
export async function lockInstitute(tx: Prisma.TransactionClient, tenantId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM tenants WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
}

/**
 * The way to reach an institute's rows. Runs the work in a transaction that has
 * app.tenant_id set, so PostgreSQL allows that institute's rows and no other. The setting
 * ends with the transaction, so the next user of a pooled connection starts without one.
 *
 * Take tenantId from the checked session or job, never from a request body or address.
 * Keep the work short and do not call another service inside it.
 */
export async function withInstitute<T>(
  db: PrismaClient,
  tenantId: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { maxWait?: number; timeout?: number },
): Promise<T> {
  const id = jobSchema.shape.tenantId.parse(tenantId);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${id}, true)`;
    return work(tx);
  }, options);
}
