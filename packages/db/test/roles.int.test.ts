import { randomUUID } from 'node:crypto';
import { DEFAULT_ROLES, PERMISSIONS, ROLE_BASES } from '@ims/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import { createInstitute, createUser, inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

const sorted = (list: { permission: string; scope: string }[]) =>
  list.map(({ permission, scope }) => `${permission}:${scope}`).sort();

describe('the roles of an institute', () => {
  it('are made with every new institute, with the default rights', async () => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      await createInstitute(tx, tenantId);
      const roles = await tx.role.findMany({ include: { permissions: true } });

      expect(roles.map((role) => role.base).sort()).toEqual([...ROLE_BASES].sort());
      for (const role of roles) {
        expect(role).toMatchObject({ isSystem: true, name: DEFAULT_ROLES[role.base].name });
        expect(sorted(role.permissions)).toEqual(sorted(DEFAULT_ROLES[role.base].grants));
      }
    });
  });

  it('use the same list of rights as the code', async () => {
    const stored = await db.permission.findMany();
    expect(stored.map(({ key }) => key).sort()).toEqual([...PERMISSIONS].sort());
  });

  it('cannot change that list from the application', async () => {
    await expect(db.permission.create({ data: { key: 'everything.do' } })).rejects.toThrow(
      /permission denied/,
    );
  });

  it('give a member only a role of the same kind and institute', async () => {
    const tenantId = randomUUID();
    for (const wrong of ['other kind', 'unknown role'] as const) {
      await inRollback(db, tenantId, async (tx) => {
        await createInstitute(tx, tenantId);
        const { id: userId } = await createUser(tx);
        const admin = await tx.role.findFirstOrThrow({ where: { base: 'admin' } });

        await expect(
          tx.membership.create({
            data: {
              tenantId,
              userId,
              role: wrong === 'other kind' ? 'teacher' : 'admin',
              roleId: wrong === 'other kind' ? admin.id : randomUUID(),
            },
          }),
        ).rejects.toThrow(/foreign key/i);
      });
    }
  });
});
