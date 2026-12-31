import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import { createBranch, createInstitute, inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

describe('a branch', () => {
  it('starts active and cannot be removed', async () => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      await createInstitute(tx, tenantId);
      expect(await createBranch(tx, tenantId)).toMatchObject({ status: 'active', phone: null });
      await expect(tx.branch.deleteMany()).rejects.toThrow(/permission denied/);
    });
  });

  it.each([
    ['the same name in capitals', { name: 'MAIN BRANCH' }],
    ['a number that is not in the stored form', { name: 'Other', phone: '042 111222333' }],
  ])('refuses %s', async (_, data) => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      await createInstitute(tx, tenantId);
      await createBranch(tx, tenantId);
      await expect(tx.branch.create({ data: { tenantId, ...data } })).rejects.toThrow(
        /[Uu]nique constraint|check constraint/,
      );
    });
  });
});
