import { describe, expect, it } from 'vitest';
import { readEnv } from './env.js';
import { testEnv } from './test-env.js';

describe('readEnv', () => {
  it('uses the default port', () => {
    expect(readEnv({ ...testEnv, PORT: undefined }).PORT).toBe(3001);
  });

  it('stops when a setting is missing', () => {
    expect(() => readEnv({ ...testEnv, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });

  it('names a wrong setting without showing its value', () => {
    const read = () => readEnv({ ...testEnv, DATABASE_URL: 'secret-value' });
    expect(read).toThrow(/DATABASE_URL/);
    expect(read).not.toThrow(/secret-value/);
  });
});
