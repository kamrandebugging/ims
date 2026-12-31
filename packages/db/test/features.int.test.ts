import { randomUUID } from 'node:crypto';
import { DEFAULT_FEATURES, FEATURES, INSTITUTE_TYPES } from '@ims/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, findFeatures, type PrismaClient, setFeature } from '../src/index.js';
import { createInstitute, inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

describe('the features of an institute', () => {
  it.each(INSTITUTE_TYPES)('start with the defaults of a new %s, on the trial', async (type) => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      expect(await createInstitute(tx, tenantId, type)).toMatchObject({ plan: 'trial' });

      expect(await findFeatures(tx, tenantId)).toEqual({ type, features: DEFAULT_FEATURES[type] });
      // Every feature has a row, also the ones that are off.
      const rows = await tx.tenantFeature.findMany();
      expect(rows.map(({ feature }) => feature).sort()).toEqual([...FEATURES].sort());
    });
  });

  it('change on the next read, and the change is in the audit log', async () => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      await createInstitute(tx, tenantId, 'school');
      const change = { tenantId, actor: { type: 'worker' }, feature: 'installments' } as const;

      await setFeature(tx, { ...change, enabled: true });
      expect((await findFeatures(tx, tenantId)).features).toContain('installments');
      await setFeature(tx, { ...change, enabled: true });
      await setFeature(tx, { ...change, enabled: false });
      expect((await findFeatures(tx, tenantId)).features).not.toContain('installments');

      const entries = await tx.auditLog.findMany({ orderBy: { id: 'asc' } });
      expect(entries.map(({ oldValue, newValue }) => [oldValue, newValue])).toEqual([
        [{ installments: false }, { installments: true }],
        [{ installments: true }, { installments: false }],
      ]);
    });
  });

  it('cannot be removed or invented', async () => {
    const tenantId = randomUUID();
    for (const statement of [
      `DELETE FROM tenant_features`,
      `INSERT INTO tenant_features VALUES ('${tenantId}', 'free_money', true)`,
    ]) {
      await inRollback(db, tenantId, async (tx) => {
        await createInstitute(tx, tenantId);
        await expect(tx.$executeRawUnsafe(statement)).rejects.toThrow(
          /permission denied|check constraint/,
        );
      });
    }
  });
});
