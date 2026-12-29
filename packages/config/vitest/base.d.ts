import type { ViteUserConfig } from 'vitest/config';

export function unitTest(options: {
  include: string[];
  coverageInclude: string[];
}): NonNullable<ViteUserConfig['test']>;
