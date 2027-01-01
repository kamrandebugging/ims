import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { idempotencyKeySchema } from '@ims/contracts';
import type { Prisma } from '@ims/db';
import { createHash } from 'node:crypto';
import type { Principal } from '../session/principal.js';
import { keyRequired, keyReused } from './errors.js';

/** The checked Idempotency-Key header. Without one the request is refused. */
export const IdempotencyKey = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const header = context.switchToHttp().getRequest<{ headers: Record<string, unknown> }>().headers[
    'idempotency-key'
  ];
  const { data } = idempotencyKeySchema.safeParse(header);
  if (data === undefined) throw keyRequired();
  return data;
});

/**
 * Does the work once for a key, and gives its first answer every time after that. A second
 * request at the same moment waits until the first is saved. When the work fails, the key is
 * free again. Everything happens in one transaction.
 */
export async function onlyOnce<T extends object>(
  tx: Prisma.TransactionClient,
  { tenantId, userId }: Principal,
  { key, operation, request }: { key: string; operation: string; request: object },
  work: () => Promise<T>,
): Promise<T> {
  const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
  const id = { tenantId, userId, key };
  const { count } = await tx.idempotencyKey.createMany({
    data: [{ ...id, operation, requestHash }],
    skipDuplicates: true,
  });
  if (count === 0) {
    const before = await tx.idempotencyKey.findFirst({ where: id });
    if (before?.requestHash !== requestHash || before.operation !== operation) throw keyReused();
    return before.response as T;
  }
  const response = await work();
  await tx.idempotencyKey.updateMany({ where: id, data: { response } });
  return response;
}
