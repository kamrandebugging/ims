import type { Message } from '@ims/contracts';
import type { Redis } from 'ioredis';

/** Whatever delivers messages: a mock now, WhatsApp and email later. */
export interface MessageProvider {
  send(message: Message): Promise<void>;
}

/** Where the mock keeps what it "sent", so a developer can read a code. */
export const MOCK_LIST = 'mock:messages';
const KEEP_SECONDS = 10 * 60;

/**
 * For a developer's computer and for tests only. It sends nothing. The settings refuse it
 * in production.
 */
export class MockMessageProvider implements MessageProvider {
  constructor(private readonly redis: Pick<Redis, 'lpush' | 'ltrim' | 'expire'>) {}

  async send(message: Message): Promise<void> {
    await this.redis.lpush(MOCK_LIST, JSON.stringify(message));
    await this.redis.ltrim(MOCK_LIST, 0, 99);
    await this.redis.expire(MOCK_LIST, KEEP_SECONDS);
  }
}
