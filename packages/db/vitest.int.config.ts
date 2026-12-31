import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Real environment variables, for example in CI, win over the local file.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    include: ['test/**/*.int.test.ts'],
    environment: 'node',
  },
});
