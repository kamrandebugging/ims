import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Real environment variables, for example in CI, win over the local file.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    // Real services on a busy computer. The default is for tests in memory.
    testTimeout: 20_000,
    hookTimeout: 60_000,
    include: ['test/**/*.int.test.ts'],
    environment: 'node',
  },
});
