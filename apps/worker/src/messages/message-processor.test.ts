import type { Message } from '@ims/contracts';
import type { PrismaClient } from '@ims/db';
import { deriveKey, seal } from '@ims/server';
import { describe, expect, it } from 'vitest';
import { messageProcessor } from './message-processor.js';
import { MOCK_LIST, MockMessageProvider } from './message-provider.js';

const key = deriveKey('unit-test-message-secret-0123456789abc', 'message');
const id = '01900000-0000-7000-8000-000000000001';
const message: Message = {
  to: { phone: '+920000001234' },
  template: 'login_code',
  values: { code: '123456' },
};
const job = (sealed: string) => ({
  data: { eventId: id, tenantId: id, type: 'login.code', payload: { sealed } },
});

function setUp() {
  const sent: Message[] = [];
  const done = new Set<string>();
  const redis = {
    set: (name: string, _value: string, _ex: string, _seconds: number, onlyNew?: string) => {
      if (onlyNew && done.has(name)) return Promise.resolve(null);
      done.add(name);
      return Promise.resolve('OK' as const);
    },
    del: (name: string) => Promise.resolve(Number(done.delete(name))),
  };
  let failures = 0;
  const provider = {
    send: (m: Message) => {
      if (failures-- > 0) return Promise.reject(new Error('provider is away'));
      sent.push(m);
      return Promise.resolve();
    },
  };
  const run = messageProcessor({} as PrismaClient, redis as never, provider, key);
  return { sent, run, failOnce: () => (failures = 1) };
}

describe('a queued message', () => {
  it('is sent once, also when its job runs twice', async () => {
    const { sent, run } = setUp();
    const sealed = seal(key, JSON.stringify(message));

    await run(job(sealed));
    await run(job(sealed));

    expect(sent).toEqual([message]);
  });

  it('is sent once when two runs happen at the same moment', async () => {
    const { sent, run } = setUp();
    const sealed = seal(key, JSON.stringify(message));

    await Promise.all([run(job(sealed)), run(job(sealed))]);

    expect(sent).toEqual([message]);
  });

  it('is sent by the retry after the provider failed', async () => {
    const { sent, run, failOnce } = setUp();
    const sealed = seal(key, JSON.stringify(message));
    failOnce();

    await expect(run(job(sealed))).rejects.toThrow('provider is away');
    await run(job(sealed));

    expect(sent).toEqual([message]);
  });

  it('goes to the email address when the phone cannot be reached', async () => {
    const { sent, run, failOnce } = setUp();
    const withEmail = { ...message, fallback: 'parent@example.test' };
    failOnce();

    await run(job(seal(key, JSON.stringify(withEmail))));

    expect(sent).toEqual([{ ...message, to: { email: 'parent@example.test' } }]);
  });

  it('that cannot be read is never retried, and its content is not named', async () => {
    const { sent, run } = setUp();
    const wrongKey = seal(deriveKey('x'.repeat(32), 'message'), JSON.stringify(message));

    for (const sealed of [wrongKey, seal(key, '{"template":"123456"}')]) {
      await expect(run(job(sealed))).rejects.toThrow('The message cannot be read.');
    }
    expect(sent).toEqual([]);
  });
});

describe('the mock provider', () => {
  it('keeps the message for a short time and sends nothing', async () => {
    const calls: unknown[][] = [];
    const record =
      (name: string) =>
      (...values: unknown[]) =>
        Promise.resolve(calls.push([name, ...values]));
    const redis = { lpush: record('lpush'), ltrim: record('ltrim'), expire: record('expire') };

    await new MockMessageProvider(redis as never).send(message);

    expect(calls).toEqual([
      ['lpush', MOCK_LIST, JSON.stringify(message)],
      ['ltrim', MOCK_LIST, 0, 99],
      ['expire', MOCK_LIST, 600],
    ]);
  });
});
