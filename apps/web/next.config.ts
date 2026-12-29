import type { NextConfig } from 'next';
import path from 'node:path';

const config: NextConfig = {
  // Keeps the production image small. See the infrastructure document.
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
};

export default config;
