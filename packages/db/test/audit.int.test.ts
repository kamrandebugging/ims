import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDemoData, seedInstituteId, SEED_USERS } from '../prisma/seed-data.js';
import { createPrismaClient, type PrismaClient, recordAudit, withInstitute } from '../src/index.js';
import { actAs } from './support/institute.js';

const url = process.env['DATABASE_URL'];
const migrationUrl = process.env['MIGRATION_DATABASE_URL'] ?? '';
if (!url || !migrationUrl) throw new Error('Start the local services first: pnpm services:up');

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

  it('is seen and written by its own institute only', async () => {
    const school = seedInstituteId(2);
    const run = db.$transaction(async (tx) => {
      await actAs(tx, academy);
      const id = await recordAudit(tx, { ...entry, action: 'branch.view', recordId: academy });
      expect(await tx.auditLog.count({ where: { id: id! } })).toBe(1);

      await actAs(tx, school);
      expect(await tx.auditLog.count({ where: { id: id! } })).toBe(0);
      await expect(
        recordAudit(tx, { ...entry, action: 'branch.view', recordId: academy }),
      ).rejects.toThrow(/row-level security/);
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

describe('an entry that is written', () => {
  const write = (tx: Parameters<Parameters<typeof withInstitute>[2]>[0]) =>
    recordAudit(tx, { ...entry, action: 'branch.view', recordId: academy });

  it.each(['UPDATE audit_logs SET reason = reason', 'DELETE FROM audit_logs'])(
    'cannot be changed by the application: %s',
    async (statement) => {
      const run = withInstitute(db, academy, async (tx) => {
        await write(tx);
        await tx.$executeRawUnsafe(statement);
      });

      await expect(run).rejects.toThrow(/permission denied/);
    },
  );

  it.each([
    'UPDATE audit_logs SET reason = reason',
    'DELETE FROM audit_logs',
    'TRUNCATE audit_logs',
  ])('is refused by the database even with the right to do it: %s', async (statement) => {
    // The migration user owns the table. Row-Level Security is lifted so that it has a
    // row to touch, and the rollback puts everything back.
    const migrator = createPrismaClient(migrationUrl);
    const run = migrator.$transaction(async (tx) => {
      await tx.$executeRaw`ALTER TABLE audit_logs NO FORCE ROW LEVEL SECURITY`;
      await write(tx);
      await tx.$executeRawUnsafe(statement);
    });

    await expect(run).rejects.toThrow(/cannot be changed or removed/);
    await migrator.$disconnect();
  });
});

describe('private data in a change', () => {
  it('leaves no full secret or identity number in the log', async () => {
    // All made up.
    const before = {
      passwordHash: 'old-hash-value',
      refreshToken: 'old-token-value',
      gatewayKeys: { integritySalt: 'old-salt-value' },
      cnic: '00000-1111111-1',
      bForm: '00000-2222222-2',
      phone: '+920000003333',
      note: 'father 00000-4444444-4, mobile 03000005555',
    };
    const after = {
      passwordHash: 'new-hash-value',
      refreshToken: 'new-token-value',
      gatewayKeys: { integritySalt: 'new-salt-value' },
      cnic: '00000-6666666-6',
      bForm: '00000-7777777-7',
      phone: '+920000008888',
      note: 'now +920000009999',
    };
    let saved = '';
    const run = withInstitute(db, academy, async (tx) => {
      const id = await recordAudit(tx, {
        ...entry,
        action: 'staff.update',
        recordId: owner,
        before,
        after,
        reason: 'Asked from 03000001212',
      });
      const rows = await tx.$queryRaw<{ row: string }[]>`
        SELECT a::text AS row FROM audit_logs a WHERE id = ${id}::uuid`;
      saved = rows[0]!.row;
      throw rollback;
    });
    await expect(run).rejects.toBe(rollback);

    const secrets = [before, after]
      .flatMap((values) => JSON.stringify(values).match(/[a-z]+-[a-z]+-value|\d{7,}/g)!)
      .concat('03000001212');
    expect(secrets.length).toBeGreaterThan(10);
    for (const value of secrets) expect(saved).not.toContain(value);
    // The change itself is still visible.
    expect(saved).toContain('passwordHash');
    expect(saved).toContain('****8888');
  });
});
