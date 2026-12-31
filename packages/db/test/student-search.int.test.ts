import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import { createInstitute, inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

it('finds a student by part of the name among 10,000 quickly', async () => {
  const tenantId = randomUUID();
  await inRollback(db, tenantId, async (tx) => {
    await createInstitute(tx, tenantId);
    const branch = await tx.branch.create({ data: { tenantId, name: 'North' } });
    await tx.$executeRaw`
      INSERT INTO students (tenant_id, branch_id, student_no, name, date_of_birth)
      SELECT ${tenantId}::uuid, ${branch.id}::uuid, 'A-' || n, 'Student ' || md5(n::text), '2015-01-01'
      FROM generate_series(1, 9999) n`;
    await tx.student.create({
      data: {
        tenantId,
        branchId: branch.id,
        studentNo: 'A-0',
        name: 'Zulqarnain Haider',
        dateOfBirth: new Date('2015-01-01'),
      },
    });
    const started = performance.now();
    const found = await tx.student.findMany({
      where: { tenantId, name: { contains: 'qarnai', mode: 'insensitive' } },
      take: 26,
    });
    expect(found.map(({ name }) => name)).toEqual(['Zulqarnain Haider']);
    expect(performance.now() - started).toBeLessThan(500);
  });
}, 30_000);
