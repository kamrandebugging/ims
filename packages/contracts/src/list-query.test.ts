import { expect, it } from 'vitest';
import { listQuerySchema } from './index.js';

it('gives 25 rows by default and never more than 100', () => {
  expect(listQuerySchema.parse({})).toEqual({ limit: 25 });
  expect(listQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
});
