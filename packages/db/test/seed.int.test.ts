import { afterAll, beforeAll, expect, it } from 'vitest';
import { seedDemoData, seedInstituteId, SEED_INSTITUTES, SEED_USERS } from '../prisma/seed-data.js';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import { actAs } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

it('adds two institutes once, however often it runs', async () => {
  const rollback = new Error('rollback');
  const run = db.$transaction(async (tx) => {
    await seedDemoData(tx);
    await seedDemoData(tx);

    const roles = [];
    for (const institute of SEED_INSTITUTES) {
      await actAs(tx, seedInstituteId(institute.number));
      expect(await tx.tenant.findMany()).toMatchObject([{ type: institute.type }]);
      expect(await tx.branch.count()).toBe(2);
      expect(await tx.membership.count()).toBe(institute.people.length);
      const shared = await tx.membership.findMany({
        where: { user: { email: 'shared.person@example.test' } },
      });
      roles.push(...shared.map((membership) => membership.role));
    }
    expect(roles).toEqual(['teacher', 'parent']);
    expect(await tx.user.count({ where: { id: { in: SEED_USERS.map((user) => user.id) } } })).toBe(
      SEED_USERS.length,
    );
    throw rollback;
  });
  await expect(run).rejects.toBe(rollback);
});
