import { keyedHash, sameText } from '../security/secrets.js';
import type { GatewayResult } from './provider.js';

/** Every way that a payment can go, with the words on the button. */
const CHOICES = {
  success: 'Pay',
  failure: 'Payment fails',
  delay: 'Pay, but the bank needs some time',
  duplicate: 'Pay, and send the callback five times',
  too_little: 'Pay only half',
  too_much: 'Pay Rs 1,000 too much',
  no_callback: 'Pay, but never send a callback',
} as const;
export type MockChoice = keyof typeof CHOICES;

/** What our side sends to start a payment. The secret signs the callbacks later. */
export interface MockRequest {
  merchantId: string;
  secret: string;
  reference: string;
  amountPaisa: string;
  description: string;
  returnUrl: string;
  expiresAt: string;
}

interface MockPayment extends MockRequest {
  status: 'waiting' | 'paid' | 'failed';
  paidPaisa: string;
  /** A slow bank: until this moment the gateway says that it waits. */
  knownFrom: number;
  /** The amount given back, by the number of our refund. */
  refunds: Record<string, string>;
}

export interface MockGatewayOptions {
  /** The address of this gateway. Its callbacks go to the API beside it. */
  url: string;
  /** Payers go back to this web app and nowhere else. */
  webUrl: string;
  /** In milliseconds, for the slow bank. */
  delay?: number;
  store: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
  };
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

/** Test keys only, so a plain hash of the text is enough. */
export const mockSignature = (secret: string, text: string) => keyedHash(Buffer.from(secret), text);

const json = (value: object, status = 200) => Response.json(value, { status });
const transactionOf = (reference: string) => `MOCK-${reference}`;

/**
 * A payment gateway for a developer's computer. It has a payment page, signs its callbacks and
 * answers our server, as a real one does. No money moves. It never runs in production.
 */
export class MockGateway {
  private readonly send: NonNullable<MockGatewayOptions['fetch']>;
  private readonly path: string;

  constructor(private readonly options: MockGatewayOptions) {
    this.send = options.fetch ?? fetch;
    this.path = new URL(options.url).pathname;
  }

  async handle(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const [kind, reference] = pathname.slice(this.path.length + 1).split('/');
    const post = request.method === 'POST';
    if (kind === 'payments' && post) return this.create((await request.json()) as MockRequest);
    if (kind === 'refunds' && post) return this.refund(request);
    const payment = reference && (await this.load(reference));
    if (!payment) return new Response('Not found', { status: 404 });
    if (kind === 'payments') {
      const correct = signed(request, payment, payment.reference);
      return correct ? json(shown(payment)) : json({}, 401);
    }
    if (kind !== 'pay') return new Response('Not found', { status: 404 });
    return post ? this.choose(payment, await request.formData()) : this.page(payment);
  }

  /** The payer is done. Sends one callback. */
  async finish(
    reference: string,
    how: { status: 'paid' | 'failed'; amountPaisa?: bigint; callbacks?: number; wait?: number },
  ): Promise<void> {
    const { status, callbacks = 1, wait = 0 } = how;
    const payment = (await this.load(reference))!;
    const paidPaisa = String(how.amountPaisa ?? payment.amountPaisa);
    const done = { ...payment, status, paidPaisa, knownFrom: Date.now() + wait };
    await this.save(done);
    const call = () => Promise.all(Array.from({ length: callbacks }, () => this.callback(done)));
    if (wait) setTimeout(() => void call(), wait).unref();
    else await call();
  }

  private async create(request: MockRequest): Promise<Response> {
    const ours = new URL(this.options.webUrl).origin;
    if (new URL(request.returnUrl).origin !== ours) return json({}, 422);
    const { reference, amountPaisa: paidPaisa } = request;
    // The same request again: what happened to the payment stays.
    if (!(await this.load(reference))) {
      await this.save({ ...request, status: 'waiting', paidPaisa, knownFrom: 0, refunds: {} });
    }
    return json({ redirectUrl: `${this.options.url}/pay/${reference}` }, 201);
  }

  private async refund(request: Request): Promise<Response> {
    const body = await request.text();
    const refund = JSON.parse(body) as Record<
      'transactionId' | 'amountPaisa' | 'reference',
      string
    >;
    const payment = await this.load(refund.transactionId.slice(transactionOf('').length));
    if (!payment) return json({}, 404);
    if (!signed(request, payment, body)) return json({}, 401);
    const refunds = { ...payment.refunds, [refund.reference]: refund.amountPaisa };
    const back = Object.values(refunds).reduce((sum, one) => sum + BigInt(one), 0n);
    if (payment.status !== 'paid' || back > BigInt(payment.paidPaisa)) return json({}, 422);
    await this.save({ ...payment, refunds });
    return json({ transactionId: `MOCK-REFUND-${refund.reference}` });
  }

  private async choose(payment: MockPayment, form: FormData): Promise<Response> {
    const { reference, returnUrl } = payment;
    const choice = form.get('choice');
    if (typeof choice !== 'string' || !Object.hasOwn(CHOICES, choice)) {
      return new Response('Choose one of the buttons.', { status: 400 });
    }
    if (shown(payment).status !== 'pending' || payment.status !== 'waiting') {
      return new Response('This payment is over.', { status: 409 });
    }
    const amount = BigInt(payment.amountPaisa);
    const { delay: wait = 20_000 } = this.options;
    const ways: Record<MockChoice, Parameters<MockGateway['finish']>[1]> = {
      success: { status: 'paid' },
      failure: { status: 'failed' },
      delay: { status: 'paid', wait },
      duplicate: { status: 'paid', callbacks: 5 },
      too_little: { status: 'paid', amountPaisa: amount / 2n },
      too_much: { status: 'paid', amountPaisa: amount + 100_000n },
      no_callback: { status: 'paid', callbacks: 0 },
    };
    await this.finish(reference, ways[choice as MockChoice]);
    const back = new URL(returnUrl);
    back.searchParams.set('reference', reference);
    return new Response(null, { status: 303, headers: { location: back.href } });
  }

  private async callback(payment: MockPayment): Promise<void> {
    const { merchantId, secret, reference, status } = payment;
    const { transactionId } = shown({ ...payment, knownFrom: 0 });
    const body = JSON.stringify({
      ...{ merchantId, eventId: `MOCK-EVENT-${reference}`, reference, status, transactionId },
      amountPaisa: payment.paidPaisa,
    });
    const headers = {
      'content-type': 'application/json',
      'x-mock-signature': mockSignature(secret, body),
    };
    const url = new URL('webhooks/payments/mock', this.options.url).href;
    // A callback that gets lost is no problem of the payer. Our server asks later.
    await this.send(url, { method: 'POST', body, headers }).catch(() => undefined);
  }

  private async load(reference: string): Promise<MockPayment | null> {
    const found = await this.options.store.get(reference);
    return found === null ? null : (JSON.parse(found) as MockPayment);
  }

  private save(payment: MockPayment): Promise<void> {
    return this.options.store.set(payment.reference, JSON.stringify(payment));
  }

  private page(payment: MockPayment): Response {
    const { amountPaisa, description, reference } = payment;
    const rupees = (Number(amountPaisa) / 100).toLocaleString('en-US', {
      minimumFractionDigits: 2,
    });
    const open = payment.status === 'waiting' && shown(payment).status === 'pending';
    const buttons = Object.entries(CHOICES)
      .map(([choice, words]) => `<button name="choice" value="${choice}">${words}</button>`)
      .join('\n');
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mock payment gateway</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 2rem auto; padding: 0 1rem; color: #1d2433; }
  h1 { font-size: 1.25rem; }
  .amount { font-size: 2rem; font-weight: 700; margin: 0; }
  .note { background: #fff4d6; padding: .5rem .75rem; border-radius: .5rem; }
  button { display: block; width: 100%; margin: .5rem 0; padding: .75rem; font: inherit; cursor: pointer;
    border: 1px solid #6b7280; border-radius: .5rem; background: #fff; color: inherit; }
  button:first-child { background: #14532d; border-color: #14532d; color: #fff; }
</style>
</head>
<body>
<main>
<h1>Mock payment gateway</h1>
<p class="note">For tests on a developer's computer. No real money moves.</p>
<p class="amount">Rs ${rupees}</p>
<p>${safe(description)}<br>Payment ${safe(reference)}</p>
${open ? `<form method="post">${buttons}</form>` : '<p>This payment is over.</p>'}
</main>
</body>
</html>`;
    return new Response(html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        // Browsers check the redirect after a form too, so the web app is named here.
        'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${new URL(this.options.webUrl).origin}; base-uri 'none'; frame-ancestors 'none'`,
      },
    });
  }
}

const safe = (text: string) =>
  text.replace(/[&<>"']/g, (sign) => `&#${String(sign.charCodeAt(0))};`);

function signed(request: Request, { secret }: MockPayment, text: string): boolean {
  return sameText(request.headers.get('x-mock-signature') ?? '', mockSignature(secret, text));
}

/** What the gateway tells our server now. */
function shown(payment: MockPayment): Omit<GatewayResult, 'amountPaisa'> & { amountPaisa: string } {
  const { reference, amountPaisa, paidPaisa, knownFrom } = payment;
  if (payment.status === 'waiting' || Date.now() < knownFrom) {
    const over = payment.status === 'waiting' && Date.now() > Date.parse(payment.expiresAt);
    return { reference, status: over ? 'expired' : 'pending', transactionId: null, amountPaisa };
  }
  const paid = payment.status === 'paid';
  return {
    ...{ reference, status: payment.status, amountPaisa: paidPaisa },
    transactionId: paid ? transactionOf(reference) : null,
  };
}
