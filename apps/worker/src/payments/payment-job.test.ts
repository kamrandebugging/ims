import type { GatewayAnswer, PrismaClient } from '@ims/db';
import { GatewayError, MerchantKeys, type PaymentProvider, PaymentProviders } from '@ims/server';
import { UnrecoverableError } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { paymentProcessor } from './payment-job.js';

const settle = vi.fn<(tx: unknown, tenantId: string, answer: GatewayAnswer) => Promise<string>>();
vi.mock('@ims/db', async (original) => ({
  ...(await original<object>()),
  settleAttempt: (...values: Parameters<typeof settle>) => settle(...values),
}));

const tenantId = '01900000-0000-7000-8000-000000000001';
const eventId = '01900000-0000-7000-8000-000000000002';
const reference = 'IMS-1';
const keys = new MerchantKeys('unit-test-payment-secret-0123456789abc');
const answer = { reference, transactionId: 'T-1', amountPaisa: 100n };

interface Setting {
  says?: GatewayAnswer | GatewayError;
  attempt?: { status?: string; expiresAt?: Date; providerTxnId?: string } | null;
  event?: { status: string; outcome: string | null; providerTxnId?: string } | null;
  gateways?: string[];
}

function setUp({ says, attempt = {}, event = null, gateways = ['first'] }: Setting) {
  const asked: unknown[] = [];
  const inquireStatus: PaymentProvider['inquireStatus'] = (merchant, wanted) => {
    asked.push([merchant, wanted]);
    return says instanceof GatewayError ? Promise.reject(says) : Promise.resolve(says!);
  };
  const providers = new PaymentProviders(
    gateways.map((name) => ({ name, inquireStatus }) as unknown as PaymentProvider),
  );
  const row = attempt && {
    ...{ reference, provider: 'first', merchantAccountId: 'm1', status: 'pending' },
    expiresAt: new Date(Date.now() + 60_000),
    ...attempt,
  };
  const marked: unknown[] = [];
  const sealed = keys.seal({ tenantId, gateway: 'first' }, { salt: 's' });
  const account = { gateway: 'first', mode: 'test', merchantId: 'M-1', keysSealed: sealed };
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    paymentAttempt: { findFirst: () => Promise.resolve(row) },
    merchantAccount: { findFirst: () => Promise.resolve(account) },
    gatewayEvent: {
      findFirst: () => Promise.resolve(event && { id: eventId, reference, ...event }),
      updateMany: ({ data }: { data: unknown }) => Promise.resolve(marked.push(data)),
    },
  };
  const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };
  const process = paymentProcessor(db as unknown as PrismaClient, providers, keys);
  const run = (type: string, payload: object) =>
    process({ data: { eventId, tenantId, type, payload } });
  return { run, asked, marked };
}
const check = (setting: Setting) => {
  const world = setUp(setting);
  return { ...world, done: world.run('payment.check', { reference }) };
};
const callback = (setting: Setting) => {
  const world = setUp(setting);
  return { ...world, done: world.run('payment.callback', { gatewayEventId: eventId }) };
};

beforeEach(() => {
  settle.mockReset();
  settle.mockImplementation((_tx, _id, { status }) => Promise.resolve(status));
});

describe('the check of a payment', () => {
  it('asks the gateway with the keys of the institute, and saves what it says', async () => {
    const says = { ...answer, status: 'paid' as const };
    const { done, asked } = check({ says });
    await done;
    expect(asked).toEqual([[{ merchantId: 'M-1', mode: 'test', keys: { salt: 's' } }, reference]]);
    expect(settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), tenantId, says);
  });

  it('asks nobody when the payment is saved already', async () => {
    const { done, asked } = check({ attempt: { status: 'paid' } });
    await done;
    expect([asked, settle.mock.calls]).toEqual([[], []]);
  });

  it.each([
    ['the gateway still waits', { ...answer, status: 'pending' as const, transactionId: null }],
    ['the gateway does not know it yet', new GatewayError('not_found')],
    ['the gateway is away', new GatewayError('unavailable')],
  ])('is tried again while %s', async (_, says) => {
    await expect(check({ says }).done).rejects.toThrow(/waits|reached/);
    expect(settle).not.toHaveBeenCalled();
  });

  it.each([
    ['waits', { ...answer, status: 'pending' as const, transactionId: null }],
    ['does not know it', new GatewayError('not_found')],
  ])('ends long after the time to pay when the gateway %s', async (_, says) => {
    await check({ says, attempt: { expiresAt: new Date(Date.now() - 20 * 60_000) } }).done;
    expect(settle.mock.calls[0]![2]).toMatchObject({ reference, status: 'expired' });
  });

  it('never ends an attempt because the gateway is away', async () => {
    const attempt = { expiresAt: new Date(0) };
    const { done } = check({ says: new GatewayError('unavailable'), attempt });
    await expect(done).rejects.toThrow('reached');
  });

  it('stops for a gateway that this server does not have', async () => {
    const { done } = check({ gateways: [] });
    await expect(done).rejects.toThrow('not available');
  });

  it('never runs again without an attempt, or with a wrong name', async () => {
    await expect(check({ attempt: null }).done).rejects.toThrow(UnrecoverableError);
    await expect(setUp({}).run('payment.check', {})).rejects.toThrow(UnrecoverableError);
    await expect(setUp({}).run('payment.other', {})).rejects.toThrow(UnrecoverableError);
    await expect(setUp({}).run('payment.callback', { gatewayEventId: eventId })).rejects.toThrow(
      UnrecoverableError,
    );
  });

  it('leaves a refund to those who calculate shares', async () => {
    await expect(setUp({}).run('payment.refunded', {})).resolves.toBeUndefined();
  });
});

describe('a callback in the queue', () => {
  const paid = { status: 'paid', outcome: null };

  it('counts only what the gateway confirms, and remembers what came of it', async () => {
    const says = { ...answer, status: 'failed' as const, transactionId: null };
    const { done, marked } = callback({ says, event: paid });
    await done;
    expect(settle.mock.calls[0]![2]).toEqual(says);
    expect(marked).toEqual([{ outcome: 'failed', processedAt: expect.any(Date) as Date }]);
  });

  it('is done once', async () => {
    const { done, asked } = callback({ event: { status: 'paid', outcome: 'paid' } });
    await done;
    expect(asked).toEqual([]);
  });

  it('about a payment that is saved already changes nothing, and other money is noticed', async () => {
    const attempt = { status: 'paid', providerTxnId: 'T-1' };
    for (const [providerTxnId, outcome] of [
      ['T-1', 'unchanged'],
      ['T-2', 'other_payment'],
    ] as const) {
      const { done, asked, marked } = callback({ attempt, event: { ...paid, providerTxnId } });
      await done;
      expect(asked).toEqual([]);
      expect(marked).toMatchObject([{ outcome }]);
    }
    expect(settle).not.toHaveBeenCalled();
  });

  it('is tried again when the gateway does not confirm it yet', async () => {
    const says = { ...answer, status: 'pending' as const, transactionId: null };
    const { done, marked } = callback({ says, event: paid });
    await expect(done).rejects.toThrow('waits');
    expect(marked).toEqual([]);
    const other = callback({ says, event: { status: 'pending', outcome: null } });
    await other.done;
    expect(other.marked).toMatchObject([{ outcome: 'waiting' }]);
  });
});
