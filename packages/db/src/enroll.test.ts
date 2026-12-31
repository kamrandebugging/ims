import { expect, it } from 'vitest';
import { placesLeft } from './enroll.js';
import type { Prisma } from './generated/prisma/client.js';

it('locks the batch before it counts the free places', async () => {
  const steps: string[] = [];
  const tx = {
    $queryRaw: () => Promise.resolve(steps.push('lock')),
    batch: { findUniqueOrThrow: () => Promise.resolve({ capacity: 30 }) },
    enrollment: { count: () => Promise.resolve(steps.push('count') + 10) },
  };
  expect(await placesLeft(tx as unknown as Prisma.TransactionClient, 't', 'b')).toBe(18);
  expect(steps).toEqual(['lock', 'count']);
});
