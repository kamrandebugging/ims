import { unitTest } from '@ims/config/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: unitTest({
    include: ['app/**/*.test.{ts,tsx}'],
    coverageInclude: ['app/**/*.{ts,tsx}'],
  }),
});
