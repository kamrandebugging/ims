import { PrismaClient, withInstitute } from '@ims/db';
import { Storage } from '@ims/server';
import { IDENTITY } from '../src/testing/admission-scenarios.js';
import { expect, it, vi } from 'vitest';
import {
  familyScenarios,
  identityScenarios,
  importCheckScenarios,
  importNumberScenarios,
  importStartScenarios,
  studentClient,
  studentScenarios,
} from '../src/testing/student-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(9);
studentScenarios(world);
familyScenarios(world);

it('opens a document only with a signed link that has not expired', async () => {
  const storage = world.app().get(Storage);
  await storage.write('files/link-test', Buffer.from('content'), 'application/pdf');
  const linkAt = async (minutesAgo: number) => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - minutesAgo * 60_000 });
    try {
      return await storage.downloadLink('files/link-test');
    } finally {
      vi.useRealTimers();
    }
  };
  expect((await world.atStorage('GET', await linkAt(9))).status).toBe(200);
  expect((await world.atStorage('GET', await linkAt(11))).status).toBe(403);
  const unsigned = (await linkAt(0)).split('?')[0]!;
  expect((await world.atStorage('GET', unsigned)).status).toBe(403);
});
identityScenarios(world);

it('leaves no identity number anywhere in the database', async () => {
  const { collector, add, enter, approve } = studentClient(world);
  const { id, branchId, cookie } = await collector();
  const student = { name: 'Private Child', dateOfBirth: '2016-05-04', identityNumber: IDENTITY };
  const application = (await enter(cookie, branchId, { student })).body;
  await approve(cookie, application.id);
  await add(cookie, branchId, '', { student, duplicateReason: 'Test of storage' });

  const db = world.app().get(PrismaClient);
  const everything = await withInstitute(db, id, async (tx) => {
    const tables = await tx.$queryRaw<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE c.relkind = 'r' AND a.attname = 'tenant_id'
        AND has_table_privilege(c.oid, 'SELECT')`;
    const texts: string[] = [];
    for (const { name } of tables) {
      const rows = await tx.$queryRawUnsafe<{ row: string }[]>(
        `SELECT t::text AS row FROM "${name}" t WHERE tenant_id = $1::uuid`,
        id,
      );
      texts.push(...rows.map(({ row }) => row));
    }
    return texts.join('\n');
  });
  expect(everything).toContain('Private Child');
  expect(everything).not.toMatch(/0000076543218|00000-7654321-8|7654321/);
});
importCheckScenarios(world);
importStartScenarios(world);
importNumberScenarios(world);
