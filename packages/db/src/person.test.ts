import { describe, expect, it } from 'vitest';
import type { PrismaClient } from './generated/prisma/client.js';
import { findOwnMemberships } from './person.js';

const userId = '01900000-0000-7000-8000-000000000001';

describe('the institutes of one person', () => {
  it('names the person and the limited role before it reads', async () => {
    const statements: string[] = [];
    const record = (strings: TemplateStringsArray) => {
      statements.push(strings.join('?'));
      return Promise.resolve([]);
    };
    const tx = { $executeRaw: record, $queryRaw: record };
    const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };

    await expect(findOwnMemberships(db as unknown as PrismaClient, userId)).resolves.toEqual([]);
    expect(statements[0]).toContain("set_config('app.user_id'");
    expect(statements[1]).toBe('SET LOCAL ROLE ims_auth');
  });

  it('refuses anything but an id', async () => {
    await expect(findOwnMemberships({} as PrismaClient, "' OR 1=1")).rejects.toThrow();
  });
});
