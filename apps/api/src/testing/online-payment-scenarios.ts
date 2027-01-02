import type { Payment } from '@ims/contracts';
import { settleAttempt } from '@ims/db';
import { GatewayError, type Merchant, PaymentProviders } from '@ims/server';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { OnlinePaymentsService } from '../payments/online-payments.service.js';
import type { InstituteWorld } from './institute-scenarios.js';
import { GATEWAY } from './merchant-account-scenarios.js';
import { linkClient } from './payment-link-scenarios.js';
import type { TestGateway } from './test-gateway.js';

const returnUrl = 'http://localhost:3000/pay/done';

/** Starts payments as the page of a family, and calls the API as a gateway. */
export function onlineClient(world: InstituteWorld) {
  const client = linkClient(world);
  const gateway = (name = GATEWAY) =>
    world.app().get(PaymentProviders).get(name) as unknown as TestGateway;
  const start = (token: string, more: { gateway?: string } = {}) =>
    world
      .app()
      .get(OnlinePaymentsService)
      .start(token, { returnUrl, ...more });
  const attempts = (tenantId: string) =>
    client.inDatabase(tenantId, (tx) =>
      tx.paymentAttempt.findMany({ where: { tenantId }, orderBy: { id: 'asc' } }),
    );
  const events = (tenantId: string) =>
    client.inDatabase(tenantId, (tx) => tx.gatewayEvent.findMany({ where: { tenantId } }));
  const jobs = async (tenantId: string) =>
    (
      await client.inDatabase(tenantId, (tx) =>
        tx.outboxEvent.findMany({ where: { tenantId, queue: 'payments' }, orderBy: { id: 'asc' } }),
      )
    ).map(({ type, payload }) => ({ type, payload }));
  const merchantOf = (merchantId: string, salt = 'salt-that-nobody-may-see'): Merchant => ({
    ...{ merchantId, mode: 'test', keys: { salt } },
  });
  /** As a server of the gateway sends it: no cookie and no header of our web app. */
  const send = async (
    sent: { body: string; headers: Record<string, string> },
    name: string = GATEWAY,
  ) => {
    const answer = await request(world.app().getHttpServer())
      .post(`/api/v1/webhooks/payments/${name}`)
      .set({ 'content-type': 'application/json', ...sent.headers })
      .send(sent.body);
    return { status: answer.status, body: answer.body as { code?: string } };
  };
  const paidEvent = (reference: string, more = {}) => ({
    ...{ eventId: `E-${reference}`, reference, status: 'paid' as const },
    ...{ transactionId: `T-${reference}`, amountPaisa: 500_000 },
    ...more,
  });
  return { ...client, gateway, start, attempts, events, jobs, merchantOf, send, paidEvent };
}

export function onlinePaymentScenarios(world: InstituteWorld): void {
  const client = onlineClient(world);
  const { linked, start, attempts, events, jobs, gateway, merchantOf, send, paidEvent } = client;
  const { pay, invoice, read, sides, inDatabase, parentOf, save, wanted, confirm, online, remove } =
    client;
  beforeEach(async () => {
    await world.resetLimits();
    gateway().failure = null;
  });

  describe('starting an online payment', () => {
    it('asks the gateway of the institute for what is to pay now', async () => {
      const at = await linked();
      await pay(at.cookie, [at.studentId], 100_000);
      const { redirectUrl, reference } = await start(at.token);
      expect(reference).toMatch(/^IMS[A-Z2-9]{17}$/);
      expect(redirectUrl).toBe(`https://gateway.example.test/${reference}`);
      expect(gateway().requests.at(-1)).toMatchObject({
        merchant: merchantOf(at.account.merchantId),
        request: { reference, amountPaisa: 400_000n, description: 'INV-0001', returnUrl },
      });
      const [attempt] = await attempts(at.id);
      expect(attempt).toMatchObject({
        ...{ status: 'pending', provider: GATEWAY, invoiceId: at.invoiceId, reference },
        ...{ amountPaisa: 400_000n, merchantAccountId: at.account.id },
      });
      expect(attempt!.startedAt).not.toBeNull();
      expect(await jobs(at.id)).toEqual([{ type: 'payment.check', payload: { reference } }]);
      expect((await invoice(at.cookie, at.invoiceId)).paidPaisa).toBe(100_000);
    });

    it('uses the gateway that was chosen, and asks when there are several', async () => {
      const at = await linked();
      await confirm(at.cookie);
      await save(at.cookie, wanted(), 'second_gateway');
      await expect(start(at.token)).rejects.toMatchObject({ code: 'CHOOSE_GATEWAY' });
      const { reference } = await start(at.token, { gateway: 'second_gateway' });
      expect(gateway('second_gateway').requests.at(-1)!.request.reference).toBe(reference);
      await expect(start(at.token, { gateway: 'nobody' })).rejects.toMatchObject({
        code: 'ONLINE_PAYMENTS_NOT_READY',
      });
    });

    it('needs a good link and something to pay', async () => {
      const at = await linked();
      await expect(start('guess')).rejects.toMatchObject({ status: 404 });
      await pay(at.cookie, [at.studentId], 500_000);
      await expect(start(at.token)).rejects.toMatchObject({ code: 'INVOICE_NOT_OPEN' });
      await remove(`invoices/${at.invoiceId}/payment-links/${at.link.id}`, {}, at.cookie);
      await expect(start(at.token)).rejects.toMatchObject({ status: 404 });
      expect(await attempts(at.id)).toEqual([]);
    });

    it('is kept when the gateway is away, and ends when it refuses', async () => {
      const at = await linked();
      gateway().failure = new GatewayError('unavailable');
      await expect(start(at.token)).rejects.toMatchObject({ code: 'GATEWAY_UNAVAILABLE' });
      gateway().failure = new GatewayError('refused');
      await expect(start(at.token)).rejects.toMatchObject({ code: 'GATEWAY_UNAVAILABLE' });
      const [away, refused] = await attempts(at.id);
      // The gateway may have it all the same, so the worker still asks.
      expect([away!.status, away!.finishedAt]).toEqual(['created', null]);
      expect(refused!.status).toBe('failed');
      expect(refused!.finishedAt).not.toBeNull();
    });
  });

  describe('an online payment', () => {
    it('is shown like every other payment, with its transaction', async () => {
      const at = await linked();
      const { reference } = await start(at.token);
      const transactionId = `T-${reference}`;
      const answer = { reference, status: 'paid', transactionId, amountPaisa: 620_000n };
      // As the worker does it after the gateway has confirmed.
      await inDatabase(at.id, (tx) => settleAttempt(tx, at.id, answer as never));
      const [attempt] = await attempts(at.id);
      const parent = await parentOf(at.id, at.studentId);
      const { body } = await read<Payment>(parent.cookie, `payments/${attempt!.paymentId}`);
      expect(body).toMatchObject({
        ...{ source: 'online', gateway: GATEWAY, transactionId },
        ...{ receivedBy: 'Online payment', amountPaisa: 620_000, advancePaisa: 120_000 },
        invoices: [{ id: at.invoiceId, paidPaisa: 500_000 }],
      });
      expect(await sides(at.cookie, body.id)).toEqual({
        ...{ cash: 620_000, fees: -500_000, advance: -120_000 },
      });
      expect((await invoice(at.cookie, at.invoiceId)).status).toBe('paid');
    });
  });

  describe('a callback of a gateway', () => {
    it('is saved once with its original words, and the worker is asked once', async () => {
      const at = await linked();
      const { reference } = await start(at.token);
      const sent = gateway().callback(merchantOf(at.account.merchantId), paidEvent(reference));
      const answers = [];
      for (let time = 0; time < 5; time += 1) answers.push((await send(sent)).status);
      expect(answers).toEqual([200, 200, 200, 200, 200]);
      const [event, ...more] = await events(at.id);
      expect(more).toEqual([]);
      expect(event).toMatchObject({
        ...{ body: sent.body, eventId: `E-${reference}`, reference, status: 'paid' },
        ...{ amountPaisa: 500_000n, merchantAccountId: at.account.id, outcome: null },
      });
      expect(await jobs(at.id)).toEqual([
        { type: 'payment.check', payload: { reference } },
        { type: 'payment.callback', payload: { gatewayEventId: event!.id } },
      ]);
      // Nothing is paid because somebody says so.
      expect((await invoice(at.cookie, at.invoiceId)).status).toBe('unpaid');
    });

    it('is refused with a wrong signature, and leaves nothing behind', async () => {
      const at = await linked();
      const { reference } = await start(at.token);
      const event = paidEvent(reference);
      const good = gateway().callback(merchantOf(at.account.merchantId), event);
      const wrong = [
        gateway().callback(merchantOf(at.account.merchantId, 'another-salt'), event),
        gateway().callback(merchantOf('M-nobody'), event),
        { ...good, headers: {} },
        { ...good, body: '{}' },
      ];
      for (const one of wrong) {
        const { status, body } = await send(one);
        expect([status, body.code]).toEqual([401, 'INVALID_SIGNATURE']);
      }
      expect((await send(good, 'nobody')).status).toBe(404);
      expect(await events(at.id)).toEqual([]);
    });

    it('never reaches the payment of another institute', async () => {
      const at = await linked();
      const other = await online();
      const { reference } = await start(at.token);
      const event = paidEvent(reference);
      const sent = gateway().callback(merchantOf(other.account.merchantId), event);
      expect((await send(sent)).status).toBe(200);
      expect(await events(at.id)).toEqual([]);
      expect(await events(other.id)).toMatchObject([{ reference, outcome: 'unknown' }]);
      expect(await jobs(other.id)).toEqual([]);
    });

    it('still counts when the link, the account or the institute was closed meanwhile', async () => {
      const at = await linked();
      const { reference } = await start(at.token);
      const { mode, merchantId } = at.account;
      await confirm(at.cookie);
      await save(at.cookie, { mode, merchantId, status: 'disabled' });
      await world.setFeature(at.id, 'online_payments', false);
      const sent = gateway().callback(merchantOf(merchantId), paidEvent(reference));
      expect((await send(sent)).status).toBe(200);
      expect(await events(at.id)).toHaveLength(1);
    });
  });
}
