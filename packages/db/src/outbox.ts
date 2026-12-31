import { newEventSchema, type NewEvent } from '@ims/contracts';
import type { Prisma } from './generated/prisma/client.js';

/**
 * Saves an event inside the transaction of the business change, so both are stored or
 * neither is. The transaction must already have set app.tenant_id to the same
 * institute. Put ids in the payload, never names or phone numbers.
 *
 * Returns the event id, which also becomes the job id in the queue.
 */
export async function addOutboxEvent(
  tx: Prisma.TransactionClient,
  event: NewEvent,
): Promise<string> {
  const { payload, ...rest } = newEventSchema.parse(event);
  const saved = await tx.outboxEvent.create({
    data: { ...rest, payload: payload as Prisma.InputJsonObject },
    select: { id: true },
  });
  return saved.id;
}
