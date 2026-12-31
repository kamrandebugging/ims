import type { Worker } from 'bullmq';
import type { Redis } from 'ioredis';

/**
 * Lets running jobs finish before the process stops. Without Redis no job can finish, and
 * waiting would last for ever. The queue then gives those jobs to another worker later.
 */
export async function closeWorker(worker: Worker | undefined, redis: Redis): Promise<void> {
  await worker?.close(redis.status !== 'ready');
}
