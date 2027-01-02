import { describe, expect, it, vi } from 'vitest';
import { paymentRequest, providerScenarios } from '../testing/provider-scenarios.js';
import { MockGateway } from './mock-gateway.js';
import { createProviders } from './mock-provider.js';
import type { Merchant } from './provider.js';

const url = 'http://gateway.test/api/v1/mock-gateway';
const merchant: Merchant = { merchantId: 'M-1', mode: 'test', keys: { secret: 's'.repeat(32) } };

/** The gateway and our side of it, which talk to each other without a network. */
function setUp({ delay = 20, callbackStatus = 200 } = {}) {
  const store = new Map<string, string>();
  const callbacks: { url: string; body: Buffer; headers: Record<string, string> }[] = [];
  const gateway = new MockGateway({
    url,
    webUrl: 'http://localhost:3000',
    delay,
    store: {
      get: (key) => Promise.resolve(store.get(key) ?? null),
      set: (key, value) => Promise.resolve(void store.set(key, value)),
    },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      callbacks.push({
        url: request.url,
        headers: Object.fromEntries(request.headers),
        body: Buffer.from(await request.arrayBuffer()),
      });
      return new Response(null, { status: callbackStatus });
    },
  });
  let online = true;
  const providers = createProviders({ NODE_ENV: 'test', MOCK_GATEWAY_URL: url }, (input, init) =>
    online
      ? gateway.handle(new Request(input, init))
      : Promise.reject(new TypeError('fetch failed')),
  );
  const choose = (reference: string, choice: string) =>
    gateway.handle(
      new Request(`${url}/pay/${reference}`, {
        method: 'POST',
        body: new URLSearchParams({ choice }),
      }),
    );
  const page = (reference: string) => gateway.handle(new Request(`${url}/pay/${reference}`));
  const provider = providers.get('mock');
  const begin = async (amountPaisa?: bigint) => {
    const request = paymentRequest(amountPaisa);
    const { redirectUrl } = await provider.createPayment(merchant, request);
    return { ...request, redirectUrl };
  };
  const ask = (reference: string) => provider.inquireStatus(merchant, reference);
  const disconnect = () => void (online = false);
  return { gateway, provider, callbacks, choose, page, begin, ask, disconnect, store };
}

providerScenarios('mock', () => {
  const { provider, callbacks, gateway, disconnect } = setUp();
  return {
    provider,
    merchant,
    disconnect,
    async finish(reference, { status, amountPaisa }) {
      await gateway.finish(reference, { status, ...(amountPaisa && { amountPaisa }) });
      return callbacks.at(-1)!;
    },
  };
});

describe('the page of the mock gateway', () => {
  it('shows the amount and every way that a payment can go', async () => {
    const { page, begin } = setUp();
    const { redirectUrl, reference } = await begin(1_234_505n);
    expect(redirectUrl).toBe(`${url}/pay/${reference}`);
    const answer = await page(reference);
    const html = await answer.text();
    expect(answer.headers.get('content-type')).toContain('text/html');
    for (const part of ['Rs 12,345.05', 'INV-0001', 'No real money', reference]) {
      expect(html).toContain(part);
    }
    const choices = ['success', 'failure', 'delay', 'duplicate', 'too_little', 'too_much'];
    for (const choice of [...choices, 'no_callback']) expect(html).toContain(`value="${choice}"`);
    expect(html).not.toContain(merchant.keys['secret']);
  });

  it('never runs what somebody typed', async () => {
    const { provider, page } = setUp();
    const request = { ...paymentRequest(), description: '<script>alert(1)</script>' };
    await provider.createPayment(merchant, request);
    expect(await (await page(request.reference)).text()).not.toContain('<script>');
  });

  it.each([
    ['success', 'paid', 250_050n, 1],
    ['failure', 'failed', 250_050n, 1],
    ['duplicate', 'paid', 250_050n, 5],
    ['too_little', 'paid', 125_025n, 1],
    ['too_much', 'paid', 350_050n, 1],
    ['no_callback', 'paid', 250_050n, 0],
  ] as const)('%s', async (choice, status, amountPaisa, calls) => {
    const { begin, choose, callbacks, provider, ask } = setUp();
    const { reference } = await begin();
    const answer = await choose(reference, choice);
    // Back to the page of the school, whatever happened.
    expect([answer.status, answer.headers.get('location')]).toEqual([
      303,
      `http://localhost:3000/pay/done?reference=${reference}`,
    ]);
    expect(await ask(reference)).toMatchObject({ status, amountPaisa });
    expect(callbacks).toHaveLength(calls);
    const events = callbacks.map((one) => provider.verifyCallback(merchant, one));
    expect(new Set(events.map(({ eventId }) => eventId)).size).toBe(Math.min(calls, 1));
    for (const one of callbacks) {
      expect(one.url).toBe('http://gateway.test/api/v1/webhooks/payments/mock');
    }
  });

  it('delay: waits first, and is paid later', async () => {
    const { begin, choose, callbacks, ask } = setUp();
    const { reference } = await begin();
    await choose(reference, 'delay');
    expect([(await ask(reference)).status, callbacks.length]).toEqual(['pending', 0]);
    await vi.waitFor(() => expect(callbacks).toHaveLength(1));
    expect((await ask(reference)).status).toBe('paid');
  });

  it('takes one payment once, and only what it knows', async () => {
    const { begin, choose, page, callbacks } = setUp();
    const { reference } = await begin();
    for (const wrong of ['something', 'constructor', '__proto__']) {
      expect((await choose(reference, wrong)).status).toBe(400);
    }
    await choose(reference, 'success');
    expect((await choose(reference, 'success')).status).toBe(409);
    expect(await (await page(reference)).text()).not.toContain('<button');
    expect(callbacks).toHaveLength(1);
    expect((await page('UNKNOWN')).status).toBe(404);
    expect((await choose('UNKNOWN', 'success')).status).toBe(404);
  });

  it('is over when its time has passed', async () => {
    const { provider, choose, ask } = setUp();
    const request = { ...paymentRequest(), expiresAt: new Date(Date.now() - 1) };
    await provider.createPayment(merchant, request);
    expect((await ask(request.reference)).status).toBe('expired');
    expect((await choose(request.reference, 'success')).status).toBe(409);
  });

  it('still finishes when our server does not take the callback', async () => {
    const { begin, choose } = setUp({ callbackStatus: 500 });
    expect((await choose((await begin()).reference, 'success')).status).toBe(303);
  });
});

describe('the mock gateway', () => {
  it('sends the payer back to our own web app only', async () => {
    const { provider } = setUp();
    const request = { ...paymentRequest(), returnUrl: 'https://other.example.test/' };
    await expect(provider.createPayment(merchant, request)).rejects.toMatchObject({
      code: 'refused',
    });
  });

  it('keeps a payment that is started a second time', async () => {
    const { provider, choose, ask } = setUp();
    const request = paymentRequest();
    const first = await provider.createPayment(merchant, request);
    await choose(request.reference, 'success');
    expect(await provider.createPayment(merchant, request)).toEqual(first);
    expect((await ask(request.reference)).status).toBe('paid');
  });

  it.each([
    ['no JSON', () => new Response('<h1>Welcome</h1>')],
    ['another shape', () => Response.json({ hello: 'world' })],
  ])('counts an answer with %s as no answer', async (_, answer) => {
    const env = { NODE_ENV: 'test', MOCK_GATEWAY_URL: url };
    const provider = createProviders(env, () => Promise.resolve(answer())).get('mock');
    const refund = { transactionId: 'T-1', amountPaisa: 1n, reference: 'R-1' };
    for (const call of [
      provider.createPayment(merchant, paymentRequest()),
      provider.inquireStatus(merchant, 'R-1'),
      provider.refund(merchant, refund),
    ]) {
      await expect(call).rejects.toMatchObject({ code: 'unavailable', retry: true });
    }
  });

  it('knows a wrong key, and takes no live account', async () => {
    const { begin, provider } = setUp();
    const { reference } = await begin();
    const other = { ...merchant, keys: { secret: 'another' } };
    await expect(provider.inquireStatus(other, reference)).rejects.toMatchObject({
      code: 'wrong_keys',
    });
    await expect(
      provider.createPayment({ ...merchant, mode: 'live' }, paymentRequest()),
    ).rejects.toMatchObject({ code: 'refused' });
  });

  it('has no other address', async () => {
    const { gateway } = setUp();
    expect((await gateway.handle(new Request(`${url}/other`))).status).toBe(404);
  });

  it('can never run in production', () => {
    const production = { NODE_ENV: 'production', MOCK_GATEWAY_URL: url };
    expect(() => createProviders(production)).toThrow('production');
    expect(createProviders({ NODE_ENV: 'production' }).names).toEqual([]);
    expect(createProviders({ NODE_ENV: 'development' }).names).toEqual([]);
  });
});
