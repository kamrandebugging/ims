import { describe, expect, it } from 'vitest';
import type { PrismaClient } from './generated/prisma/client.js';
import { findInvitingInstitute } from './link.js';

describe('the institute of a link', () => {
  it('is read with the limited role, for this one hash', async () => {
    const statements: string[] = [];
    const record = (strings: TemplateStringsArray) => {
      statements.push(strings.join('?'));
      return Promise.resolve([]);
    };
    const tx = { $executeRaw: record, $queryRaw: record };
    const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };

    expect(await findInvitingInstitute(db as unknown as PrismaClient, 'hash')).toBeNull();
    expect(statements[0]).toContain("set_config('app.link_hash'");
    expect(statements[1]).toBe('SET LOCAL ROLE ims_auth');
  });
});
