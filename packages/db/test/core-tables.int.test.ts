import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import {
  actAs,
  createBranch,
  createInstitute,
  createUser,
  inRollback,
} from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

const instituteA = randomUUID();
const instituteB = randomUUID();

describe('institutes, branches and users', () => {
  it('saves two institutes with branches, and one account for a person', async () => {
    await inRollback(db, instituteA, async (tx) => {
      await createInstitute(tx, instituteA);
      await createBranch(tx, instituteA);
      const user = await createUser(tx);

      await actAs(tx, instituteB);
      await createInstitute(tx, instituteB);
      await createBranch(tx, instituteB);

      expect(await tx.branch.findMany()).toEqual([
        expect.objectContaining({ tenantId: instituteB }),
      ]);
      // The account is the same whichever institute is asking.
      expect(await tx.user.findUnique({ where: { id: user.id } })).not.toBeNull();
    });
  });

  it('hides another institute and its branches', async () => {
    await inRollback(db, instituteA, async (tx) => {
      await createInstitute(tx, instituteA);
      const branch = await createBranch(tx, instituteA);

      await actAs(tx, instituteB);
      expect(await tx.tenant.findUnique({ where: { id: instituteA } })).toBeNull();
      expect(await tx.branch.findUnique({ where: { id: branch.id } })).toBeNull();
      expect((await tx.branch.updateMany({ data: { name: 'Taken' } })).count).toBe(0);
      expect((await tx.tenant.updateMany({ data: { name: 'Taken' } })).count).toBe(0);
    });
  });

  it('refuses a branch written for another institute', async () => {
    await expect(
      inRollback(db, instituteA, async (tx) => {
        await createInstitute(tx, instituteA);
        await createBranch(tx, instituteB);
      }),
    ).rejects.toThrow(/row-level security|Foreign key/);
  });

  it('fails instead of answering when no institute is set', async () => {
    await expect(db.tenant.findMany()).rejects.toThrow(/app\.tenant_id|type uuid/);
    await expect(db.branch.findMany()).rejects.toThrow(/app\.tenant_id|type uuid/);
  });

  it.each([
    ['a phone number that does not start with +92', { phone: '03001234567' }],
    ['an email address with capitals', { email: 'Person@example.test' }],
    ['no phone number and no email address', {}],
  ])('refuses an account with %s', async (_, contact) => {
    await expect(
      inRollback(db, instituteA, (tx) =>
        tx.user.create({ data: { name: 'Test person', ...contact } }),
      ),
    ).rejects.toThrow(/users_(phone|email|contact)_check/);
  });

  it('keeps one account for each phone number', async () => {
    // Made up: 0 is not used after +92, so this cannot be a real number.
    const phone = '+920000000000';
    await expect(
      inRollback(db, instituteA, async (tx) => {
        await tx.user.create({ data: { name: 'First', phone } });
        await tx.user.create({ data: { name: 'Second', phone } });
      }),
    ).rejects.toThrow(/Unique constraint/);
  });
});
