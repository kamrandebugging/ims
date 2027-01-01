import { describe, expect, it } from 'vitest';
import {
  type Callback,
  GatewayError,
  type Merchant,
  type PaymentProvider,
  type PaymentRequest,
} from '../payments/provider.js';

/** A gateway that a test can play the payer of. */
export interface ProviderWorld {
  provider: PaymentProvider;
  merchant: Merchant;
  /** The payer finishes on the page of the gateway. Gives the callback it sends. */
  finish: (
    reference: string,
    how: { status: 'paid' | 'failed'; amountPaisa?: bigint },
  ) => Promise<Callback>;
  /** The gateway cannot be reached from now on. */
  disconnect: () => void;
}

let made = 0;
export const paymentRequest = (amountPaisa = 250_050n): PaymentRequest => ({
  reference: `TEST${String((made += 1)).padStart(16, '0')}`,
  amountPaisa,
  description: 'INV-0001',
  returnUrl: 'http://localhost:3000/pay/done',
  expiresAt: new Date(Date.now() + 60_000),
});

/**
 * What every gateway must do. A new one runs this same list in its own test file, so the
 * invoices and payments never need to know which gateway it is.
 */
export function providerScenarios(name: string, start: () => ProviderWorld): void {
  const code = (wanted: GatewayError['code']) => expect.objectContaining({ code: wanted }) as Error;

  describe(`the gateway "${name}"`, () => {
    it('has a name, and names the keys that it needs', () => {
      const { provider, merchant } = start();
      expect(provider.name).toBe(name);
      expect(Object.keys(merchant.keys).sort()).toEqual([...provider.keyNames].sort());
    });

    it('opens a page for the payer, and waits', async () => {
      const { provider, merchant } = start();
      const request = paymentRequest();
      const { redirectUrl } = await provider.createPayment(merchant, request);
      expect(redirectUrl).toMatch(/^https?:\/\//);
      expect(await provider.inquireStatus(merchant, request.reference)).toMatchObject({
        reference: request.reference,
        status: 'pending',
        transactionId: null,
      });
    });

    it('tells the same about a payment in the callback and when it is asked', async () => {
      const { provider, merchant, finish } = start();
      const request = paymentRequest();
      await provider.createPayment(merchant, request);
      const callback = await finish(request.reference, { status: 'paid' });

      expect(provider.merchantOf(callback)).toBe(merchant.merchantId);
      const { eventId, ...told } = provider.verifyCallback(merchant, callback);
      expect(eventId).not.toBe('');
      expect(told).toEqual({
        reference: request.reference,
        status: 'paid',
        transactionId: expect.stringMatching(/./) as string,
        amountPaisa: 250_050n,
      });
      expect(await provider.inquireStatus(merchant, request.reference)).toEqual(told);
    });

    it('gives one event the same number each time', async () => {
      const { provider, merchant, finish } = start();
      const request = paymentRequest();
      await provider.createPayment(merchant, request);
      const callback = await finish(request.reference, { status: 'paid' });
      const [first, again] = [1, 2].map(() => provider.verifyCallback(merchant, callback));
      expect(first!.eventId).toBe(again!.eventId);
    });

    it('says what was really paid, not what was asked', async () => {
      const { provider, merchant, finish } = start();
      const request = paymentRequest();
      await provider.createPayment(merchant, request);
      const callback = await finish(request.reference, { status: 'paid', amountPaisa: 100n });
      expect(provider.verifyCallback(merchant, callback).amountPaisa).toBe(100n);
    });

    it('says that a payment failed', async () => {
      const { provider, merchant, finish } = start();
      const request = paymentRequest();
      await provider.createPayment(merchant, request);
      const callback = await finish(request.reference, { status: 'failed' });
      expect(provider.verifyCallback(merchant, callback).status).toBe('failed');
      expect((await provider.inquireStatus(merchant, request.reference)).status).toBe('failed');
    });

    it('refuses a callback that was changed, or signed with another key', async () => {
      const { provider, merchant, finish } = start();
      const request = paymentRequest();
      await provider.createPayment(merchant, request);
      const callback = await finish(request.reference, { status: 'paid' });

      const text = callback.body.toString();
      const changed = { ...callback, body: Buffer.from(text.replace('250050', '950050')) };
      expect(changed.body.toString()).not.toBe(text);
      expect(() => provider.verifyCallback(merchant, changed)).toThrow(code('invalid_signature'));
      const keys = Object.fromEntries(provider.keyNames.map((key) => [key, 'x'.repeat(40)]));
      expect(() => provider.verifyCallback({ ...merchant, keys }, callback)).toThrow(
        code('invalid_signature'),
      );
      expect(() => provider.verifyCallback(merchant, { ...callback, headers: {} })).toThrow(
        GatewayError,
      );
    });

    it('refuses what is no callback at all', () => {
      const { provider, merchant } = start();
      for (const body of ['', 'hello', '[]', '{"reference":1}']) {
        const callback = { body: Buffer.from(body), headers: {} };
        expect(provider.merchantOf(callback)).toBeNull();
        expect(() => provider.verifyCallback(merchant, callback)).toThrow(GatewayError);
      }
    });

    it('does not know a payment that was never started', async () => {
      const { provider, merchant } = start();
      const { reference } = paymentRequest();
      await expect(provider.inquireStatus(merchant, reference)).rejects.toThrow(code('not_found'));
    });

    it('gives money back once for a refund, and never more than was paid', async () => {
      const { provider, merchant, finish } = start();
      const request = paymentRequest();
      await provider.createPayment(merchant, request);
      await finish(request.reference, { status: 'paid' });
      const { transactionId } = await provider.inquireStatus(merchant, request.reference);
      const refund = {
        transactionId: transactionId!,
        amountPaisa: 200_000n,
        reference: 'refund-1',
      };
      const first = await provider.refund(merchant, refund);
      expect(first.transactionId).not.toBe('');
      expect(await provider.refund(merchant, refund)).toEqual(first);
      await expect(provider.refund(merchant, { ...refund, reference: 'refund-2' })).rejects.toThrow(
        code('refused'),
      );
    });

    it('says when it cannot be reached, so the work is tried again', async () => {
      const { provider, merchant, disconnect } = start();
      disconnect();
      const request = paymentRequest();
      const calls = [
        provider.createPayment(merchant, request),
        provider.inquireStatus(merchant, request.reference),
        provider.refund(merchant, { transactionId: 'x', amountPaisa: 1n, reference: 'r' }),
      ];
      for (const call of calls) await expect(call).rejects.toThrow(code('unavailable'));
    });
  });
}
