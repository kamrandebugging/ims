import type { Prisma } from './generated/prisma/client.js';

type Transaction = Prisma.TransactionClient;

/**
 * How many more students fit into a batch. The batch stays locked until the transaction
 * ends, so two people never take the last place.
 */
export async function placesLeft(tx: Transaction, tenantId: string, batchId: string) {
  await tx.$queryRaw`SELECT 1 FROM batches WHERE id = ${batchId}::uuid FOR UPDATE`;
  const batch = await tx.batch.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id: batchId } },
  });
  const taken = await tx.enrollment.count({ where: { tenantId, batchId, status: 'active' } });
  return batch.capacity - taken;
}
