import { unitTest } from '@ims/config/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    ...unitTest({
      include: ['src/**/*.test.{ts,tsx}'],
      coverageInclude: ['src/**/*.{ts,tsx}'],
    }),
    // Many tests run the whole app and real password hashes. Five seconds are too few on a
    // busy computer.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
