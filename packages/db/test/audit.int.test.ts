import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDemoData, seedInstituteId, SEED_USERS } from '../prisma/seed-data.js';
import { createPrismaClient, type PrismaClient, recordAudit, withInstitute } from '../src/index.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(async () => {
  db = createPrismaClient(url);
  await db.$transaction(seedDemoData);
});
afterAll(() => db.$disconnect());

const academy = seedInstituteId(1);
const owner = SEED_USERS[0]!.id;
const rollback = new Error('rollback');

const entry = {
  tenantId: academy,
  actor: { type: 'user' as const, userId: owner },
  recordType: 'branch',
};

describe('the audit entry of a change', () => {
  it('records a new, a changed and a removed record', async () => {
    const run = withInstitute(db, academy, async (tx) => {
      const branch = await tx.branch.create({ data: { tenantId: academy, name: 'East' } });
      await recordAudit(tx, {
        ...entry,
        action: 'branch.create',
        recordId: branch.id,
        after: branch,
      });
      const renamed = await tx.branch.update({
        where: { id: branch.id },
        data: { name: 'West' },
      });
      await recordAudit(tx, {
        ...entry,
        action: 'branch.update',
        recordId: branch.id,
        before: branch,
        after: renamed,
        reason: 'Moved',
      });
      await tx.branch.delete({ where: { id: branch.id } });
      await recordAudit(tx, {
        ...entry,
        action: 'branch.delete',
        recordId: branch.id,
        before: renamed,
      });

      const saved = await tx.auditLog.findMany({
        where: { recordId: branch.id },
        orderBy: { id: 'asc' },
      });
      expect(saved).toMatchObject([
        { action: 'branch.create', actorUserId: owner, oldValue: null, newValue: { name: 'East' } },
        {
          action: 'branch.update',
          oldValue: { name: 'East' },
          newValue: { name: 'West' },
          reason: 'Moved',
        },
        { action: 'branch.delete', oldValue: { name: 'West' }, newValue: null },
      ]);
      expect(saved[1]!.oldValue).toEqual({ name: 'East' });
      expect(saved[1]!.createdAt).toBeInstanceOf(Date);
      throw rollback;
    });

    await expect(run).rejects.toBe(rollback);
  });

  it('is undone with the change it describes', async () => {
    let recordId = '';
    const run = withInstitute(db, academy, async (tx) => {
      const branch = await tx.branch.create({ data: { tenantId: academy, name: 'East' } });
      recordId = branch.id;
      await recordAudit(tx, { ...entry, action: 'branch.create', recordId, after: branch });
      throw rollback;
    });
    await expect(run).rejects.toBe(rollback);

    const left = await withInstitute(db, academy, (tx) =>
      tx.auditLog.count({ where: { recordId } }),
    );
    expect(left).toBe(0);
  });
});
