import type { Worker } from 'bullmq';
import type { Redis } from 'ioredis';

/** Docker ends a container 10 seconds after it asked it to stop. */
const LIMIT = 5_000;

/**
 * Lets running jobs finish before the process stops, for a few seconds. Without Redis no
 * job can finish, so it does not wait. The queue gives what is left to another worker, and
 * every job can run again.
 */
export async function closeWorker(
  worker: Pick<Worker, 'close'> | undefined,
  redis: Pick<Redis, 'status'>,
  limit = LIMIT,
): Promise<void> {
  if (!worker) return;
  let timer: NodeJS.Timeout | undefined;
  const tooLong = new Promise<void>((resolve) => (timer = setTimeout(resolve, limit)));
  await Promise.race([worker.close(redis.status !== 'ready'), tooLong]);
  clearTimeout(timer);
}
