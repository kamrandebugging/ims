import { randomUUID } from 'node:crypto';
import { DEFAULT_SETTINGS, INSTITUTE_TYPES } from '@ims/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import { createInstitute, inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

describe('the settings of an institute', () => {
  it.each(INSTITUTE_TYPES)('start with the defaults of a new %s', async (type) => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      expect(await createInstitute(tx, tenantId, type)).toMatchObject({ type });

      const { updatedAt, ...settings } = await tx.tenantSettings.findFirstOrThrow();
      expect(updatedAt).toBeInstanceOf(Date);
      expect(settings).toEqual({
        tenantId,
        logoFileId: null,
        collectIdentity: false,
        studentNoPrefix: 'A',
        lastStudentNo: 0,
        lastInvoiceNo: 0,
        lastReceiptNo: 0,
        ...DEFAULT_SETTINGS[type],
      });
    });
  });

  it.each([
    ['a day that some months do not have', { dueDay: 31 }],
    ['a due day before the invoice day', { invoiceDay: 12, dueDay: 11 }],
    ['a late fee of nothing', { lateFeePaisa: 0n }],
    ['more than the whole fee', { lateJoinPercent: 101 }],
    ['an unknown way of attendance', { attendanceMode: 'sometimes' }],
  ])('refuse %s', async (_, data) => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      await createInstitute(tx, tenantId);
      await expect(tx.tenantSettings.updateMany({ data })).rejects.toThrow(/check constraint/);
    });
  });

  it('accept a late fee in paisa and cannot be removed', async () => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      await createInstitute(tx, tenantId);
      await tx.tenantSettings.updateMany({ data: { lateFeePaisa: 20_000n } });
      expect(await tx.tenantSettings.findFirst()).toMatchObject({ lateFeePaisa: 20_000n });
      await expect(tx.tenantSettings.deleteMany()).rejects.toThrow(/permission denied/);
    });
  });
});
