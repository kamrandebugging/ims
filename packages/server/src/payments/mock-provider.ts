import { z } from 'zod';
import { sameText } from '../security/secrets.js';
import { type MockRequest, mockSignature } from './mock-gateway.js';
import {
  type Callback,
  GATEWAY_STATUSES,
  GatewayError,
  type GatewayEvent,
  type GatewayResult,
  type Merchant,
  type PaymentProvider,
  PaymentProviders,
  type PaymentRequest,
  type RefundRequest,
} from './provider.js';

const resultSchema = z.object({
  reference: z.string().min(1),
  status: z.enum(GATEWAY_STATUSES),
  transactionId: z.string().nullable(),
  amountPaisa: z.string().regex(/^\d+$/).transform(BigInt),
});
const callbackSchema = resultSchema.extend({ merchantId: z.string(), eventId: z.string().min(1) });

const ERRORS: Record<number, GatewayError['code']> = { 401: 'wrong_keys', 404: 'not_found' };

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Our side of the mock gateway. */
class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock';
  readonly keyNames = ['secret'];

  constructor(
    private readonly url: string,
    private readonly send: Fetch,
  ) {}

  async createPayment(merchant: Merchant, request: PaymentRequest) {
    // A real account never belongs here.
    if (merchant.mode !== 'test') throw new GatewayError('refused');
    const { reference, description, returnUrl } = request;
    const body: MockRequest = {
      ...{ merchantId: merchant.merchantId, secret: merchant.keys['secret']! },
      ...{ reference, description, returnUrl },
      amountPaisa: String(request.amountPaisa),
      expiresAt: request.expiresAt.toISOString(),
    };
    const init = { method: 'POST', body: JSON.stringify(body) };
    return this.call('payments', init, z.object({ redirectUrl: z.url() }));
  }

  merchantOf(callback: Callback): string | null {
    return read(callback)?.merchantId ?? null;
  }

  verifyCallback(merchant: Merchant, callback: Callback): GatewayEvent {
    const value = read(callback);
    const signature = callback.headers['x-mock-signature'];
    if (!value || typeof signature !== 'string') throw new GatewayError('invalid_message');
    const right = mockSignature(merchant.keys['secret']!, callback.body.toString());
    if (!sameText(signature, right)) throw new GatewayError('invalid_signature');
    const { eventId, reference, status, transactionId, amountPaisa } = value;
    return { eventId, reference, status, transactionId, amountPaisa };
  }

  async inquireStatus(merchant: Merchant, reference: string): Promise<GatewayResult> {
    const headers = { 'x-mock-signature': mockSignature(merchant.keys['secret']!, reference) };
    return this.call(`payments/${reference}`, { headers }, resultSchema);
  }

  async refund(merchant: Merchant, refund: RefundRequest) {
    const body = JSON.stringify({ ...refund, amountPaisa: String(refund.amountPaisa) });
    const headers = { 'x-mock-signature': mockSignature(merchant.keys['secret']!, body) };
    const init = { method: 'POST', body, headers };
    return this.call('refunds', init, z.object({ transactionId: z.string() }));
  }

  private async call<T>(path: string, init: RequestInit, schema: z.ZodType<T>): Promise<T> {
    let answer: Response;
    try {
      answer = await this.send(`${this.url}/${path}`, {
        ...init,
        headers: { 'content-type': 'application/json', ...init.headers },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new GatewayError('unavailable');
    }
    if (answer.status >= 500) throw new GatewayError('unavailable');
    if (!answer.ok) throw new GatewayError(ERRORS[answer.status] ?? 'refused');
    // For example the page of a proxy. It says nothing about the payment, so we ask again later.
    const value = schema.safeParse(await answer.json().catch(() => undefined));
    if (!value.success) throw new GatewayError('unavailable');
    return value.data;
  }
}

function read({ body }: Callback) {
  try {
    return callbackSchema.safeParse(JSON.parse(body.toString())).data ?? null;
  } catch {
    return null;
  }
}

/**
 * The gateways that this server can use. The API and the worker both call it, so they always
 * have the same list. Real ones are added here in stories 58 to 60.
 */
export function createProviders(
  env: { NODE_ENV: string; MOCK_GATEWAY_URL?: string | undefined },
  send: Fetch = fetch,
): PaymentProviders {
  if (!env.MOCK_GATEWAY_URL) return new PaymentProviders([]);
  // The settings refuse it too. This stands even when somebody changes them.
  if (env.NODE_ENV === 'production') {
    throw new Error('The mock payment gateway never runs in production.');
  }
  return new PaymentProviders([new MockPaymentProvider(env.MOCK_GATEWAY_URL, send)]);
}
