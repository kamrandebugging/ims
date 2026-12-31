import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type Prisma, type PrismaClient } from '../src/index.js';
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

/** An institute with one branch and one member. Leaves the transaction acting as it. */
async function setUp(tx: Prisma.TransactionClient, tenantId: string, userId?: string) {
  await actAs(tx, tenantId);
  await createInstitute(tx, tenantId);
  const branch = await createBranch(tx, tenantId);
  const user = userId ?? (await createUser(tx)).id;
  const membership = await tx.membership.create({
    data: { tenantId, userId: user, role: 'teacher' },
  });
  return { userId: user, branchId: branch.id, membershipId: membership.id };
}

/** Both institutes, then the work is done as institute A. */
const withTwoInstitutes = (
  work: (
    tx: Prisma.TransactionClient,
    a: Awaited<ReturnType<typeof setUp>>,
    b: Awaited<ReturnType<typeof setUp>>,
  ) => Promise<unknown>,
) =>
  inRollback(db, instituteB, async (tx) => {
    const b = await setUp(tx, instituteB);
    const a = await setUp(tx, instituteA);
    await work(tx, a, b);
  });

describe('memberships', () => {
  it('gives one account a different role in each institute', async () => {
    await inRollback(db, instituteA, async (tx) => {
      const { userId } = await setUp(tx, instituteA);
      await actAs(tx, instituteB);
      await createInstitute(tx, instituteB);
      await tx.membership.create({ data: { tenantId: instituteB, userId, role: 'parent' } });

      expect(await tx.membership.findMany({ where: { userId } })).toMatchObject([
        { role: 'parent', status: 'invited', allBranches: false },
      ]);
      await actAs(tx, instituteA);
      expect(await tx.membership.findMany({ where: { userId } })).toMatchObject([
        { role: 'teacher' },
      ]);
    });
  });

  it('refuses a second membership of the same person in one institute', async () => {
    await expect(
      withTwoInstitutes((tx, a) =>
        tx.membership.create({
          data: { tenantId: instituteA, userId: a.userId, role: 'admin' },
        }),
      ),
    ).rejects.toThrow(/Unique constraint/);
  });

  it('hides the memberships and branch lists of another institute', async () => {
    await withTwoInstitutes(async (tx, _a, b) => {
      expect(await tx.membership.findUnique({ where: { id: b.membershipId } })).toBeNull();
      await actAs(tx, instituteB);
      await tx.membershipBranch.create({
        data: { tenantId: instituteB, membershipId: b.membershipId, branchId: b.branchId },
      });

      await actAs(tx, instituteA);
      expect(await tx.membershipBranch.count()).toBe(0);
      expect((await tx.membershipBranch.deleteMany()).count).toBe(0);
    });
  });

  it('lists a branch of the same institute, and removes the list with the membership', async () => {
    await withTwoInstitutes(async (tx, a) => {
      await tx.membershipBranch.create({
        data: { tenantId: instituteA, membershipId: a.membershipId, branchId: a.branchId },
      });
      await tx.membership.delete({ where: { id: a.membershipId } });
      expect(await tx.membershipBranch.count()).toBe(0);
    });
  });

  it('refuses a membership written for another institute', async () => {
    await expect(
      withTwoInstitutes(async (tx) => {
        const { id } = await createUser(tx);
        await tx.membership.create({ data: { tenantId: instituteB, userId: id, role: 'admin' } });
      }),
    ).rejects.toThrow(/row-level security/);
  });
});

describe('a row cannot point to the record of another institute', () => {
  it('refuses a branch of another institute in a branch list', async () => {
    await expect(
      withTwoInstitutes((tx, a, b) =>
        tx.membershipBranch.create({
          data: { tenantId: instituteA, membershipId: a.membershipId, branchId: b.branchId },
        }),
      ),
    ).rejects.toThrow(/Foreign key constraint/);
  });

  it('refuses a membership of another institute in a branch list', async () => {
    await expect(
      withTwoInstitutes((tx, a, b) =>
        tx.membershipBranch.create({
          data: { tenantId: instituteA, membershipId: b.membershipId, branchId: a.branchId },
        }),
      ),
    ).rejects.toThrow(/Foreign key constraint/);
  });
});
