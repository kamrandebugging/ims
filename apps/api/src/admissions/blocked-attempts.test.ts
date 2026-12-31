import { Logger } from '@nestjs/common';
import { expect, it, vi } from 'vitest';
import { LIMITS, RateLimiter } from '../auth/rate-limiter.js';
import { FakeRedis } from '../testing/fake-redis.js';

it('records a blocked form without the address it came from', async () => {
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const limiter = new RateLimiter(new FakeRedis() as never);
  const address = '203.0.113.77';
  for (let sent = 0; sent < 10; sent += 1) {
    await limiter.attempt(LIMITS.applicationAddress, address);
  }
  await expect(limiter.attempt(LIMITS.applicationAddress, address)).rejects.toMatchObject({
    code: 'TOO_MANY_REQUESTS',
  });
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ event: 'attempt_blocked', limit: 'application:address' }),
  );
  expect(JSON.stringify(warn.mock.calls)).not.toContain(address);
});
