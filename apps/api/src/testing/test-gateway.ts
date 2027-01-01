import {
  type Callback,
  GatewayError,
  type GatewayEvent,
  type GatewayResult,
  type Merchant,
  type PaymentProvider,
  type PaymentRequest,
} from '@ims/server';

/** A gateway in the memory of a test. Its callbacks are signed with the key itself. */
export class TestGateway implements PaymentProvider {
  readonly keyNames = ['salt'];
  readonly requests: { merchant: Merchant; request: PaymentRequest }[] = [];
  /** Set it to let the gateway refuse, or be away. */
  failure: GatewayError | null = null;

  constructor(readonly name = 'test_gateway') {}

  createPayment(merchant: Merchant, request: PaymentRequest) {
    if (this.failure) return Promise.reject(this.failure);
    this.requests.push({ merchant, request });
    return Promise.resolve({ redirectUrl: `https://gateway.example.test/${request.reference}` });
  }

  /** What the gateway sends about a payment. */
  callback(merchant: Merchant, event: Omit<GatewayEvent, 'amountPaisa'> & { amountPaisa: number }) {
    const body = JSON.stringify({ merchant: merchant.merchantId, ...event });
    return { body, headers: { 'x-test-signature': merchant.keys['salt']! } };
  }

  merchantOf({ body }: Callback): string | null {
    try {
      return (JSON.parse(body.toString()) as { merchant?: string }).merchant ?? null;
    } catch {
      return null;
    }
  }

  verifyCallback(merchant: Merchant, { body, headers }: Callback): GatewayEvent {
    if (headers['x-test-signature'] !== merchant.keys['salt']) {
      throw new GatewayError('invalid_signature');
    }
    const value = JSON.parse(body.toString()) as GatewayEvent;
    return { ...value, amountPaisa: BigInt(value.amountPaisa) };
  }

  inquireStatus(): Promise<GatewayResult> {
    return Promise.reject(new GatewayError('not_found'));
  }

  refund(): Promise<never> {
    return Promise.reject(new GatewayError('refused'));
  }
}
