import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import { classroom, refused } from './support/classroom.js';
import { inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

describe('a payment link in the database', () => {
  it('shows somebody with the token its institute, and no other row or column', async () => {
    const tenantId = randomUUID();
    await inRollback(db, tenantId, async (tx) => {
      const { branchId, enrollmentId, userId: createdBy } = await classroom(tx, tenantId);
      const { id: invoiceId } = await tx.invoice.create({
        data: {
          ...{ tenantId, branchId, enrollmentId, invoiceNo: 'INV-1' },
          ...{ period: new Date('2026-05-01'), dueDate: new Date('2026-05-10') },
        },
      });
      const mine = randomUUID();
      const link = { tenantId, invoiceId, createdBy, tokenSealed: 'x', expiresAt: new Date() };
      await tx.paymentLink.create({ data: { ...link, tokenHash: mine } });
      await tx.paymentLink.create({ data: { ...link, tokenHash: randomUUID() } });
      await refused(tx, 'DELETE FROM payment_links', /permission denied/);
      await refused(tx, "UPDATE payment_links SET token_hash = 'x'", /permission denied/);

      await tx.$executeRaw`SELECT set_config('app.link_hash', ${mine}, true)`;
      await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
      const rows = await tx.$queryRaw`SELECT tenant_id, token_hash FROM payment_links`;
      expect(rows).toEqual([{ tenant_id: tenantId, token_hash: mine }]);
      await expect(tx.$queryRaw`SELECT invoice_id FROM payment_links`).rejects.toThrow(
        /permission denied/,
      );
    });
  });
});
