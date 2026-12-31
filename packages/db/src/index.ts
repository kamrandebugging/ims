import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export type { Prisma } from './generated/prisma/client.js';
export { addOutboxEvent } from './outbox.js';
export { PrismaClient };

/**
 * Creates the database client for the API and worker.
 * The address must point to PgBouncer and use the ims_app user.
 */
export function createPrismaClient(connectionString: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString, connectionTimeoutMillis: 5_000 });
  return new PrismaClient({ adapter });
}
