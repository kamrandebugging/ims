import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPrismaClient,
  nextStudentNo,
  type Prisma,
  type PrismaClient,
  withInstitute,
} from '../src/index.js';
import { createInstitute } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

async function institute() {
  const tenantId = randomUUID();
  await withInstitute(db, tenantId, (tx) => createInstitute(tx, tenantId));
  return tenantId;
}
const next = (tenantId: string) => withInstitute(db, tenantId, (tx) => nextStudentNo(tx, tenantId));

describe('student numbers', () => {
  it('are all different when many are given at once', async () => {
    const [one, two] = [await institute(), await institute()];
    const given = await Promise.all([one, two, one, one, two, one, one].map(next));
    expect(given.filter((_, i) => ![1, 4].includes(i)).sort()).toEqual([
      'A-0001',
      'A-0002',
      'A-0003',
      'A-0004',
      'A-0005',
    ]);
    // Another institute has the same numbers.
    expect([given[1], given[4]].sort()).toEqual(['A-0001', 'A-0002']);
  });

  it('are unique for one institute only, and never go back', async () => {
    const [one, two] = [await institute(), await institute()];
    const student = async (tx: Prisma.TransactionClient, tenantId: string) => {
      const branch =
        (await tx.branch.findFirst()) ??
        (await tx.branch.create({ data: { tenantId, name: 'North' } }));
      const dateOfBirth = new Date('2015-01-01');
      const data = {
        tenantId,
        branchId: branch.id,
        studentNo: 'A-0001',
        name: 'Test',
        dateOfBirth,
      };
      return tx.student.create({ data });
    };
    for (const id of [one, two]) await withInstitute(db, id, (tx) => student(tx, id));
    await expect(withInstitute(db, one, (tx) => student(tx, one))).rejects.toThrow(/constraint/i);

    await next(one);
    const back = (lastStudentNo: number) =>
      withInstitute(db, one, (tx) =>
        tx.tenantSettings.update({ where: { tenantId: one }, data: { lastStudentNo } }),
      );
    await expect(back(0)).rejects.toThrow(/cannot go down/);
    await expect(withInstitute(db, one, (tx) => tx.student.deleteMany())).rejects.toThrow(
      /permission denied/,
    );
  });
});
