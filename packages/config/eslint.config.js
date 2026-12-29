import { base } from './eslint/base.js';

// The .d.ts file only describes vitest/base.js, so there is nothing to lint in it.
export default [{ ignores: ['**/*.d.ts'] }, ...base(import.meta.dirname)];
