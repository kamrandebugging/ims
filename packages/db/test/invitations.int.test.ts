import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import { createInstitute, inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

const PHONE = '+920000000001';

describe('a staff invitation in the database', () => {
  async function setUp(work: Parameters<typeof inRollback>[2], tenantId: string) {
    await inRollback(db, tenantId, async (tx) => {
      await createInstitute(tx, tenantId);
      await work(tx);
    });
  }
  const invitation = (tenantId: string, invitedBy: string) => ({
    tenantId,
    invitedBy,
    name: 'New Teacher',
    phone: PHONE,
    role: 'teacher' as const,
    tokenHash: randomUUID(),
    expiresAt: new Date(),
  });

  it.each([
    ['two ways to reach the person', { email: 'a@example.test' }],
    ['no way to reach the person', { phone: null }],
    ['a parent', { role: 'parent' as const }],
    ['both an acceptance and a cancellation', { acceptedAt: new Date(), cancelledAt: new Date() }],
  ])('refuses %s', async (_, wrong) => {
    const tenantId = randomUUID();
    await setUp(async (tx) => {
      const { id } = await tx.user.create({ data: { name: 'Owner', email: `${tenantId}@x.test` } });
      const data = { ...invitation(tenantId, id), ...wrong };
      await expect(tx.staffInvitation.create({ data })).rejects.toThrow(/constraint/i);
    }, tenantId);
  });

  it('is open once for a person, and can be made again after it is cancelled', async () => {
    const tenantId = randomUUID();
    await setUp(async (tx) => {
      const { id } = await tx.user.create({ data: { name: 'Owner', email: `${tenantId}@x.test` } });
      const data = { ...invitation(tenantId, id), cancelledAt: new Date() };
      await tx.staffInvitation.create({ data });
      await tx.staffInvitation.create({ data: invitation(tenantId, id) });
      await expect(tx.staffInvitation.create({ data: invitation(tenantId, id) })).rejects.toThrow(
        /constraint/i,
      );
    }, tenantId);
  });

  it('shows somebody with a link its institute, and no other row or column', async () => {
    const tenantId = randomUUID();
    await setUp(async (tx) => {
      const { id } = await tx.user.create({ data: { name: 'Owner', email: `${tenantId}@x.test` } });
      const mine = await tx.staffInvitation.create({ data: invitation(tenantId, id) });
      await tx.staffInvitation.create({
        data: { ...invitation(tenantId, id), phone: '+920000000002' },
      });
      await tx.$executeRaw`SELECT set_config('app.link_hash', ${mine.tokenHash}, true)`;
      await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
      const rows = await tx.$queryRaw`SELECT tenant_id, token_hash FROM invitations`;
      expect(rows).toEqual([{ tenant_id: tenantId, token_hash: mine.tokenHash }]);
      await expect(tx.$queryRaw`SELECT phone FROM invitations`).rejects.toThrow(
        /permission denied/,
      );
    }, tenantId);
  });
});
