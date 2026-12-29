/** Settings for unit tests, shared by every app and package. */
export function unitTest({ include, coverageInclude }) {
  return {
    include,
    environment: 'node',
    // A focused test would hide every other test, so it fails here as well as in CI.
    allowOnly: false,
    coverage: {
      provider: 'v8',
      enabled: true,
      include: coverageInclude,
      // main.ts only starts the process. The image check in CI starts it for real.
      exclude: ['**/*.test.{ts,tsx}', '**/test-env.ts', '**/main.ts', '**/generated/**'],
      reporter: ['text', 'json-summary'],
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  };
}
