import { describe, expect, it } from 'vitest';
import type { PrismaClient } from './generated/prisma/client.js';
import { findInstituteBySlug, findInvitingInstitute, findLinkedInstitute } from './link.js';

describe('the institute of a link or a web name', () => {
  it.each([
    ['app.link_hash', findInvitingInstitute],
    ['app.link_hash', findLinkedInstitute],
    ['app.slug', findInstituteBySlug],
  ])('is read with the limited role, after %s is set', async (setting, find) => {
    const statements: string[] = [];
    const record = (strings: TemplateStringsArray) => {
      statements.push(strings.join('?'));
      return Promise.resolve([]);
    };
    const tx = { $executeRaw: record, $queryRaw: record };
    const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };

    expect(await find(db as unknown as PrismaClient, 'value')).toBeNull();
    expect(statements[0]).toContain(`set_config('${setting}'`);
    expect(statements[1]).toBe('SET LOCAL ROLE ims_auth');
  });
});
