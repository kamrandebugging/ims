import { expect, it } from 'vitest';
import { healthSchema } from './index.js';

it('accepts a known service and rejects anything else', () => {
  expect(healthSchema.safeParse({ status: 'ok', service: 'api' }).success).toBe(true);
  expect(healthSchema.safeParse({ status: 'ok', service: 'other' }).success).toBe(false);
  expect(healthSchema.safeParse({ status: 'down', service: 'api' }).success).toBe(false);
});
