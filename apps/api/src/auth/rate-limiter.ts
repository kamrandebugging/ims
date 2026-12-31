import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError, sha256 } from '@ims/server';
import { Redis } from 'ioredis';

export interface Limit {
  /** What is counted, for example "login". */
  name: string;
  max: number;
  minutes: number;
}

/** The limits of the API design and the login design. */
export const LIMITS = {
  loginAccount: { name: 'login:account', max: 5, minutes: 15 },
  // The same person's email and phone number together.
  loginPerson: { name: 'login:person', max: 5, minutes: 15 },
  loginAddress: { name: 'login:address', max: 30, minutes: 15 },
  secondFactorAccount: { name: 'second-factor:account', max: 5, minutes: 15 },
  secondFactorAddress: { name: 'second-factor:address', max: 30, minutes: 15 },
  resetAccount: { name: 'reset:account', max: 3, minutes: 15 },
  resetAddress: { name: 'reset:address', max: 10, minutes: 15 },
  codeRequestPhone: { name: 'code-request:phone', max: 3, minutes: 15 },
  codeRequestAddress: { name: 'code-request:address', max: 30, minutes: 15 },
  codeVerifyPhone: { name: 'code-verify:phone', max: 5, minutes: 15 },
  codeVerifyAddress: { name: 'code-verify:address', max: 30, minutes: 15 },
  signupCodePhone: { name: 'signup-code:phone', max: 3, minutes: 15 },
  // We pay for these messages, and anybody can ask for one.
  signupCodeAddress: { name: 'signup-code:address', max: 10, minutes: 60 },
  signupPhone: { name: 'signup:phone', max: 5, minutes: 15 },
  signupAddress: { name: 'signup:address', max: 20, minutes: 60 },
  // Counted only after a correct code.
  signupDay: { name: 'signup:day', max: 10, minutes: 24 * 60 },
  // Each invitation sends a message that we pay for.
  inviteContact: { name: 'invite:contact', max: 5, minutes: 60 },
  inviteInstitute: { name: 'invite:institute', max: 100, minutes: 24 * 60 },
  acceptAddress: { name: 'accept:address', max: 20, minutes: 15 },
  // A link of somebody with an account also checks a password.
  acceptLink: { name: 'accept:link', max: 5, minutes: 15 },
  // The public admission form.
  applicationAddress: { name: 'application:address', max: 10, minutes: 60 },
  documentAddress: { name: 'document:address', max: 30, minutes: 60 },
  reauthenticate: { name: 'reauthenticate', max: 5, minutes: 15 },
} satisfies Record<string, Limit>;

/** Counts one attempt and returns the count and the time left, in one step. */
const COUNT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('PTTL', KEYS[1]) }`;

@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);

  constructor(@Inject(Redis) private readonly redis: Redis) {}

  /** Refuses with 429 when the key has used up the limit. */
  async attempt(limit: Limit, subject: string): Promise<void> {
    const key = this.key(limit, subject);
    let count: number;
    let left: number;
    try {
      [count, left] = (await this.redis.eval(COUNT, 1, key, limit.minutes * 60_000)) as [
        number,
        number,
      ];
    } catch (error) {
      // Without the counter, guessing would be free. So nobody can try until it is back.
      this.logger.error(`Attempts cannot be counted: ${(error as Error).message}`);
      throw new AppError({
        status: 429,
        code: 'TOO_MANY_REQUESTS',
        title: 'Please try again shortly',
        detail: 'Please wait a minute and try again.',
        retryAfterSeconds: 60,
      });
    }
    if (count <= limit.max) return;

    const seconds = Math.max(1, Math.ceil(left / 1000));
    // For monitoring. The subject is only shown as part of its hash.
    this.logger.warn({ event: 'attempt_blocked', limit: limit.name, subject: key.slice(-12) });
    throw new AppError({
      status: 429,
      code: 'TOO_MANY_REQUESTS',
      title: 'Too many attempts',
      detail: `Please try again in ${Math.ceil(seconds / 60)} minutes.`,
      retryAfterSeconds: seconds,
    });
  }

  /** Forgets the attempts, after a success. */
  async clear(limit: Limit, subject: string): Promise<void> {
    await this.redis.del(this.key(limit, subject)).catch((error: Error) => {
      this.logger.warn(`Attempts not cleared: ${error.message}`);
    });
  }

  /** Phone numbers and addresses are not written to Redis. */
  private key(limit: Limit, subject: string): string {
    return `limit:${limit.name}:${sha256(subject)}`;
  }
}
