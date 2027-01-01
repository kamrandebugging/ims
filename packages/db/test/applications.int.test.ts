import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, findInstituteBySlug, type PrismaClient } from '../src/index.js';
import { createInstitute, createUser, inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

describe('an application in the database', () => {
  it.each([
    ['no consent version', { consentVersion: '' }],
    ['a language that has no text', { consentLanguage: 'fr' }],
    ['an identity number without its encrypted form', { identityLast4: '1234' }],
    ['a phone number in another form', { guardianPhone: '0300 0000000' }],
    ['another source', { source: 'email' }],
    ['a rejection without a reason', { status: 'rejected' as const, decidedAt: new Date() }],
    ['a decision by nobody', { status: 'approved' as const }],
    ['an office application by nobody', { source: 'office', consentMethod: 'paper' }],
    ['a paper form from the internet', { consentMethod: 'paper' }],
  ])('refuses %s', async (_, wrong) => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      await createInstitute(tx, tenantId);
      const branch = await tx.branch.create({ data: { tenantId, name: 'North' } });
      const data = {
        tenantId,
        branchId: branch.id,
        reference: 'A',
        source: 'online',
        course: 'Class 1',
        studentName: 'Child',
        dateOfBirth: new Date('2020-01-01'),
        guardianName: 'Parent',
        guardianRelation: 'father',
        guardianPhone: '+920000000001',
        consentVersion: '2026-12-31',
        consentLanguage: 'en',
        consentedAt: new Date(),
      };
      await tx.application.create({ data });
      await expect(
        tx.application.create({ data: { ...data, reference: 'B', ...wrong } }),
      ).rejects.toThrow(/constraint/i);
    });
  });
});

describe('the web name of an institute', () => {
  it('shows ims_auth one active institute and no other', async () => {
    const [open, closed] = [randomUUID(), randomUUID()];
    await inRollback(db, open, async (tx) => {
      await createInstitute(tx, open);
      const { slug } = await tx.tenant.findUniqueOrThrow({ where: { id: open } });
      await tx.$executeRaw`SELECT set_config('app.user_id', ${closed}, true)`;
      const visible = async (name: string) => {
        await tx.$executeRaw`SELECT set_config('app.slug', ${name}, true)`;
        await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
        const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM tenants`;
        await tx.$executeRaw`RESET ROLE`;
        return rows.map(({ id }) => id);
      };
      expect(await visible(slug)).toEqual([open]);
      expect(await visible('')).toEqual([]);
      await tx.tenant.update({ where: { id: open }, data: { status: 'suspended' } });
      expect(await visible(slug)).toEqual([]);
    });
    expect(await findInstituteBySlug(db, `none-${open}`)).toBeNull();
  });
});

it('takes back a rejection, and never an approval', async () => {
  const tenantId = randomUUID();
  await inRollback(db, tenantId, async (tx) => {
    await createInstitute(tx, tenantId);
    const branch = await tx.branch.create({ data: { tenantId, name: 'North' } });
    const { id: decidedBy } = await createUser(tx);
    const { id } = await tx.application.create({
      data: {
        tenantId,
        branchId: branch.id,
        reference: 'A',
        source: 'online',
        course: 'Class 1',
        studentName: 'Child',
        dateOfBirth: new Date('2020-01-01'),
        guardianName: 'Parent',
        guardianRelation: 'father',
        guardianPhone: '+920000000001',
        consentVersion: '2026-12-31',
        consentLanguage: 'en',
        consentedAt: new Date(),
      },
    });
    const change = (data: object) => tx.application.updateMany({ where: { tenantId, id }, data });
    const open = { status: 'new', decidedBy: null, decidedAt: null, rejectionReason: null };
    await change({ status: 'rejected', decidedBy, decidedAt: new Date(), rejectionReason: 'Full' });
    expect(await change(open)).toEqual({ count: 1 });
    await change({ status: 'approved', decidedBy, decidedAt: new Date() });
    await expect(change(open)).rejects.toThrow(/cannot change its status/);
  });
});
