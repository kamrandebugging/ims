import { expect, it } from 'vitest';
import { createPrismaClient } from './index.js';

it('creates a client without connecting', async () => {
  const client = createPrismaClient('postgresql://ims_app:unused@127.0.0.1:1/ims');
  expect(typeof client.$queryRaw).toBe('function');
  await client.$disconnect();
});
