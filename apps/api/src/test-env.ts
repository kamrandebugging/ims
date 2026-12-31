/** Settings for unit tests. Nothing listens on port 1, so no test can reach a real service. */
export const testEnv = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/test',
  CACHE_REDIS_URL: 'redis://127.0.0.1:1',
  AUTH_SECRET: 'unit-test-auth-secret-0123456789abcdef',
  MESSAGE_SECRET: 'unit-test-message-secret-0123456789abc',
};
