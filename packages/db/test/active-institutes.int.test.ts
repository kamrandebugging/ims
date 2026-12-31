import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPrismaClient, findActiveInstitutes, type PrismaClient } from '../src/index.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

it('gives the worker the ids of active institutes, and shows ims_auth no other time', async () => {
  const add = async (status: 'active' | 'suspended') => {
    const id = randomUUID();
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${id}, true)`;
      const data = { id, name: 'Test institute', slug: `test-${id}`, type: 'school' as const };
      await tx.tenant.create({ data: { ...data, status } });
    });
    return id;
  };
  const [active, suspended] = [await add('active'), await add('suspended')];
  const found = await findActiveInstitutes(db);
  expect(found).toContain(active);
  expect(found).not.toContain(suspended);

  const seen = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.user_id', ${randomUUID()}, true)`;
    await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
    return tx.$queryRaw<object[]>`SELECT id FROM tenants`;
  });
  expect(seen).toEqual([]);
});
