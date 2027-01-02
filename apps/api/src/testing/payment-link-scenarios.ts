import type { PaymentLink } from '@ims/contracts';
import { randomToken, sha256 } from '@ims/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { PaymentLinksService } from '../payments/payment-links.service.js';
import type { InstituteWorld } from './institute-scenarios.js';
import { merchantClient } from './merchant-account-scenarios.js';

const DAY = 24 * 60 * 60 * 1000;

/** Calls the API as the office that sends payment links, and opens them as a parent does. */
export function linkClient(world: InstituteWorld) {
  const client = merchantClient(world);
  const link = async (cookie: string, invoiceId: string) => {
    const answer = await client.post(`invoices/${invoiceId}/payment-links`, {}, cookie);
    return {
      status: answer.status,
      body: answer.body as unknown as PaymentLink & { code?: string },
    };
  };
  const tokenOf = ({ url }: PaymentLink) => url.split('#')[1]!;
  const open = (token: string) => world.app().get(PaymentLinksService).open(token);
  /** An institute with a gateway, and an invoice with its link. */
  const linked = async () => {
    const at = await client.online();
    const invoiceId = await client.bill(at);
    const { body, status } = await link(at.cookie, invoiceId);
    expect(status).toBe(201);
    return { ...at, invoiceId, link: body, token: tokenOf(body) };
  };
  return { ...client, link, tokenOf, open, linked };
}

export function paymentLinkScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = linkClient(world);
  const { link, tokenOf, open, linked, online, paying, bill, pay, person, parentOf } = client;
  const { inDatabase, remove, save, confirm, wanted, post } = client;
  const closed = { status: 404, code: 'NOT_FOUND' };

  describe('a payment link', () => {
    it('opens the correct invoice, with what is to pay now', async () => {
      const at = await linked();
      expect(at.link.url).toMatch(/^http:\/\/localhost:3000\/pay#[\w-]{43}$/);
      expect(Date.parse(at.link.expiresAt)).toBeGreaterThan(Date.now() + 29 * DAY);
      expect(await open(at.token)).toMatchObject({
        tenantId: at.id,
        invoiceId: at.invoiceId,
        invoiceNo: 'INV-0001',
        amountPaisa: 500_000n,
      });
      await pay(at.cookie, [at.studentId], 200_000);
      expect((await open(at.token)).amountPaisa).toBe(300_000n);
      await pay(at.cookie, [at.studentId], 300_000);
      expect((await open(at.token)).amountPaisa).toBe(0n);
    });

    it('is stored so that the database alone opens nothing', async () => {
      const at = await linked();
      const rows = await inDatabase(at.id, (tx) =>
        tx.paymentLink.findMany({ where: { tenantId: at.id } }),
      );
      const audit = await world.auditRows(at.id);
      expect(audit.at(-1)).toMatchObject({ action: 'payment_link.create', recordId: at.link.id });
      expect(JSON.stringify([rows, audit])).not.toContain(at.token);
      expect(rows[0]!.tokenHash).toBe(sha256(at.token));
    });

    it('is given again while it is good for a week, also to two people at once', async () => {
      const at = await online();
      const invoiceId = await bill(at);
      const both = await Promise.all([link(at.cookie, invoiceId), link(at.cookie, invoiceId)]);
      expect(both[0].body).toEqual(both[1].body);
      await inDatabase(at.id, (tx) =>
        tx.paymentLink.updateMany({
          where: { tenantId: at.id },
          data: { expiresAt: new Date(Date.now() + 6 * DAY) },
        }),
      );
      const next = await link(at.cookie, invoiceId);
      expect(next.body.id).not.toBe(both[0].body.id);
      // The one that a parent may have already still works.
      for (const { body } of [both[0], next]) {
        expect((await open(tokenOf(body))).invoiceId).toBe(invoiceId);
      }
    });

    it('reveals nothing when it is guessed, cancelled or too old', async () => {
      const at = await linked();
      for (const guess of [randomToken(), at.token.slice(1), '', at.link.id]) {
        await expect(open(guess)).rejects.toMatchObject(closed);
      }
      const path = `invoices/${at.invoiceId}/payment-links/${at.link.id}`;
      const cancelled = await remove(path, {}, at.cookie);
      expect([cancelled.status, cancelled.body]).toEqual([200, { status: 'cancelled' }]);
      await expect(open(at.token)).rejects.toMatchObject(closed);
      expect((await remove(path, {}, at.cookie)).status).toBe(404);
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({
        action: 'payment_link.cancel',
      });

      const fresh = await link(at.cookie, at.invoiceId);
      expect(fresh.body.id).not.toBe(at.link.id);
      await inDatabase(at.id, (tx) =>
        tx.paymentLink.updateMany({
          where: { tenantId: at.id, id: fresh.body.id },
          data: { expiresAt: new Date(Date.now() - 1000) },
        }),
      );
      await expect(open(tokenOf(fresh.body))).rejects.toMatchObject(closed);
    });

    it('opens nothing when the institute stopped online payments or is suspended', async () => {
      const at = await linked();
      await world.setFeature(at.id, 'online_payments', false);
      await expect(open(at.token)).rejects.toMatchObject(closed);
      await world.setFeature(at.id, 'online_payments', true);
      await inDatabase(at.id, (tx) =>
        tx.tenant.updateMany({ where: { id: at.id }, data: { status: 'suspended' } }),
      );
      await expect(open(at.token)).rejects.toMatchObject(closed);
    });

    it('is made only for an open invoice, and when a gateway is ready', async () => {
      const at = await paying();
      const invoiceId = await bill(at);
      const early = await link(at.cookie, invoiceId);
      expect([early.status, early.body.code]).toEqual([409, 'ONLINE_PAYMENTS_NOT_READY']);
      await confirm(at.cookie);
      const account = wanted();
      await save(at.cookie, { ...account, status: 'disabled' });
      expect((await link(at.cookie, invoiceId)).status).toBe(409);
      await save(at.cookie, account);
      await pay(at.cookie, [at.studentId], 500_000);
      const late = await link(at.cookie, invoiceId);
      expect([late.status, late.body.code]).toEqual([409, 'INVOICE_NOT_OPEN']);
    });

    it('is made and cancelled only by people who take money in the branch', async () => {
      const at = await linked();
      const branch = await post('branches', { name: 'North' }, at.cookie);
      const people = {
        accountant: await person(at.id, 'accountant'),
        north: await person(at.id, 'accountant', [branch.body['id'] as string]),
        teacher: await person(at.id, 'teacher'),
        parent: await parentOf(at.id, at.studentId),
        otherOwner: await online(),
      };
      const seen: Record<string, number[]> = {};
      const path = `invoices/${at.invoiceId}/payment-links/${at.link.id}`;
      for (const [name, { cookie }] of Object.entries(people).reverse()) {
        seen[name] = [
          (await link(cookie, at.invoiceId)).status,
          (await remove(path, {}, cookie)).status,
        ];
      }
      expect(seen).toEqual({
        accountant: [201, 200],
        north: [404, 404],
        teacher: [403, 403],
        parent: [403, 403],
        otherOwner: [404, 404],
      });
    });
  });
}
