import type { PrismaClient } from '@ims/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginCleanup } from './login-cleanup.js';

afterEach(() => vi.useRealTimers());

function fakeDb(fails = false) {
  const before: Date[] = [];
  const table = {
    deleteMany: ({ where }: { where: { expiresAt: { lt: Date } } }) => {
      before.push(where.expiresAt.lt);
      return fails ? Promise.reject(new Error('down')) : Promise.resolve({ count: 2 });
    },
  };
  const authSession = { deleteMany: () => Promise.resolve({ count: 0 }) };
  const db = { loginCode: table, passwordReset: table, trustedDevice: table, authSession };
  return { db: db as unknown as PrismaClient, before };
}

describe('the cleanup of old login data', () => {
  it('runs after a minute and then every hour, keeping one day', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T10:00:00Z') });
    const { db, before } = fakeDb();
    const cleanup = new LoginCleanup(db);
    cleanup.onApplicationBootstrap();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(before).toHaveLength(3);
    expect(before[0]).toEqual(new Date('2026-12-30T10:01:00Z'));
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(before).toHaveLength(6);

    await cleanup.beforeApplicationShutdown();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(before).toHaveLength(6);
  });

  it('goes on when the database is away', async () => {
    await expect(new LoginCleanup(fakeDb(true).db).run()).resolves.toBeUndefined();
  });
});
