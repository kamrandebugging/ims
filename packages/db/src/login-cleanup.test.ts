import { describe, expect, it } from 'vitest';
import type { PrismaClient } from './generated/prisma/client.js';
import { deleteOldLoginData } from './login-cleanup.js';

describe('deleteOldLoginData', () => {
  it('deletes what expired more than a day ago and counts it', async () => {
    const limits: Date[] = [];
    const table = {
      deleteMany: ({ where }: { where: { expiresAt: { lt: Date } } }) => {
        limits.push(where.expiresAt.lt);
        return Promise.resolve({ count: 2 });
      },
    };
    const db = { loginCode: table, passwordReset: table, trustedDevice: table };

    const count = await deleteOldLoginData(
      db as unknown as PrismaClient,
      new Date('2026-12-31T12:00:00Z'),
    );

    expect(count).toBe(6);
    expect(limits).toEqual(Array(3).fill(new Date('2026-12-30T12:00:00Z')));
  });
});
