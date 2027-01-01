import { describe, expect, it } from 'vitest';
import { paymentRequest, providerScenarios } from '../testing/provider-scenarios.js';
import { keyedHash, sameText } from '../security/secrets.js';
import {
  type Callback,
  GatewayError,
  type GatewayResult,
  type Merchant,
  type PaymentProvider,
  PaymentProviders,
} from './provider.js';

/** The smallest gateway there can be, in memory. It proves that the list can be passed. */
function exampleGateway(name: string) {
  const payments = new Map<string, GatewayResult & { refunds: Map<string, bigint> }>();
  let online = true;
  const call = () => (online ? Promise.resolve() : Promise.reject(new GatewayError('unavailable')));
  const sign = (merchant: Merchant, body: Buffer) =>
    keyedHash(Buffer.from(merchant.keys['secret']!), body.toString());
  const read = ({ body }: Callback) => {
    try {
      const value = JSON.parse(body.toString()) as Record<string, unknown> | null;
      return typeof value?.['merchant'] === 'string' ? (value as Record<string, string>) : null;
    } catch {
      return null;
    }
  };

  const provider: PaymentProvider = {
    name,
    keyNames: ['secret'],
    async createPayment(_merchant, { reference, amountPaisa }) {
      await call();
      const waiting = { reference, status: 'pending', transactionId: null } as const;
      payments.set(reference, { ...waiting, amountPaisa, refunds: new Map() });
      return { redirectUrl: `https://${name}.example.test/${reference}` };
    },
    merchantOf: (callback) => read(callback)?.['merchant'] ?? null,
    verifyCallback(merchant, callback) {
      const value = read(callback);
      const signature = callback.headers['x-signature'];
      if (!value || typeof signature !== 'string') throw new GatewayError('invalid_message');
      if (!sameText(signature, sign(merchant, callback.body))) {
        throw new GatewayError('invalid_signature');
      }
      return {
        eventId: value['event']!,
        reference: value['reference']!,
        status: value['status'] as GatewayResult['status'],
        transactionId: value['transaction'] ?? null,
        amountPaisa: BigInt(value['amount']!),
      };
    },
    async inquireStatus(_merchant, reference) {
      await call();
      const found = payments.get(reference);
      if (!found) throw new GatewayError('not_found');
      const { status, transactionId, amountPaisa } = found;
      return { reference, status, transactionId, amountPaisa };
    },
    async refund(_merchant, { transactionId, amountPaisa, reference }) {
      await call();
      const paid = [...payments.values()].find((one) => one.transactionId === transactionId)!;
      const { refunds } = paid;
      const before = [...refunds.values()].reduce((sum, one) => sum + one, 0n);
      if (!refunds.has(reference) && before + amountPaisa > paid.amountPaisa) {
        throw new GatewayError('refused');
      }
      refunds.set(reference, amountPaisa);
      return { transactionId: `R-${reference}` };
    },
  };
  const merchant: Merchant = { merchantId: 'M-1', mode: 'test', keys: { secret: 'k'.repeat(32) } };
  return {
    provider,
    merchant,
    finish(
      reference: string,
      { status, amountPaisa }: { status: 'paid' | 'failed'; amountPaisa?: bigint },
    ) {
      const payment = payments.get(reference)!;
      payment.status = status;
      payment.amountPaisa = amountPaisa ?? payment.amountPaisa;
      payment.transactionId = status === 'paid' ? `T-${reference}` : null;
      const body = Buffer.from(
        JSON.stringify({
          ...{ merchant: merchant.merchantId, event: `E-${reference}`, reference, status },
          transaction: payment.transactionId,
          amount: String(payment.amountPaisa),
        }),
      );
      return Promise.resolve({ body, headers: { 'x-signature': sign(merchant, body) } });
    },
    disconnect: () => void (online = false),
  };
}

providerScenarios('example', () => exampleGateway('example'));

describe('the list of gateways', () => {
  it('gives the one that the merchant account names', async () => {
    const [first, second] = [exampleGateway('first'), exampleGateway('second')];
    const providers = new PaymentProviders([first.provider, second.provider]);
    expect(providers.names).toEqual(['first', 'second']);
    // The same lines for every gateway: this is all that the payment code knows.
    for (const [name, { merchant }] of Object.entries({ first, second })) {
      const { redirectUrl } = await providers.get(name).createPayment(merchant, paymentRequest());
      expect(redirectUrl).toContain(name);
    }
  });

  it('refuses a name that is not there, and the same name twice', () => {
    const { provider } = exampleGateway('first');
    const providers = new PaymentProviders([provider]);
    expect(providers.has('other')).toBe(false);
    expect(() => providers.get('other')).toThrow(GatewayError);
    expect(() => new PaymentProviders([provider, provider])).toThrow('first');
  });
});

describe('an error of a gateway', () => {
  it('says what happened, and whether to try again', () => {
    const error = new GatewayError('unavailable');
    expect(error.message).toBe('The payment gateway cannot be reached.');
    expect(error.retry).toBe(true);
    expect(new GatewayError('refused').retry).toBe(false);
  });
});
