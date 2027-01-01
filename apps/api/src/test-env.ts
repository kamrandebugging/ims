/** Settings for unit tests. Nothing listens on port 1, so no test can reach a real service. */
export const testEnv = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/test',
  CACHE_REDIS_URL: 'redis://127.0.0.1:1',
  AUTH_SECRET: 'unit-test-auth-secret-0123456789abcdef',
  MESSAGE_SECRET: 'unit-test-message-secret-0123456789abc',
  PAYMENT_SECRET: 'unit-test-payment-secret-0123456789abc',
  R2_ENDPOINT: 'http://127.0.0.1:1',
  R2_BUCKET: 'test',
  R2_ACCESS_KEY_ID: 'unit-test',
  R2_SECRET_ACCESS_KEY: 'unit-test-storage-secret-0123456789abc',
};
