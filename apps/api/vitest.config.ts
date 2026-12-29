import { unitTest } from '@ims/config/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: unitTest({
    include: ['src/**/*.test.{ts,tsx}'],
    coverageInclude: ['src/**/*.{ts,tsx}'],
  }),
});
