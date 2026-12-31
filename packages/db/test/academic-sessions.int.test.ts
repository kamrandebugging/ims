import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import { createInstitute, inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

const session = (tenantId: string, name: string, start: string, end: string) => ({
  tenantId,
  name,
  startDate: new Date(start),
  endDate: new Date(end),
});

describe('an academic session in the database', () => {
  it.each([
    ['dates the wrong way round', { startDate: '2029-04-01', endDate: '2029-03-31' }],
    ['a day that another session has', { startDate: '2028-03-31', endDate: '2029-03-30' }],
    ['the same name in capitals', { name: 'SESSION A' }],
    ['a second current one', { isCurrent: true }],
  ])('refuses %s', async (_, wrong) => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      await createInstitute(tx, tenantId);
      const first = session(tenantId, 'Session A', '2027-04-01', '2028-03-31');
      await tx.academicSession.create({ data: { ...first, isCurrent: true } });
      const {
        startDate = '2028-04-01',
        endDate = '2029-03-31',
        ...more
      } = wrong as {
        startDate?: string;
        endDate?: string;
      };
      const data = { ...session(tenantId, 'Session B', startDate, endDate), ...more };
      await expect(tx.academicSession.create({ data })).rejects.toThrow(/constraint/i);
    });
  });

  it('may have the dates of another institute, and cannot be removed', async () => {
    const [one, two] = [randomUUID(), randomUUID()];
    for (const tenantId of [one, two]) {
      await inRollback(db, tenantId, async (tx) => {
        await createInstitute(tx, tenantId);
        const data = session(tenantId, 'Session A', '2027-04-01', '2028-03-31');
        expect(await tx.academicSession.create({ data })).toMatchObject({ isCurrent: false });
        await expect(tx.academicSession.deleteMany()).rejects.toThrow(/permission denied/);
      });
    }
  });
});
