import { describe, expect, it } from 'vitest';
import { readEnv } from './env.js';

describe('readEnv', () => {
  it('uses the default port', () => {
    expect(readEnv({}).PORT).toBe(3001);
  });

  it('stops on a wrong value and names the setting without showing it', () => {
    expect(() => readEnv({ PORT: 'secret-value' })).toThrow(/PORT/);
    expect(() => readEnv({ PORT: 'secret-value' })).not.toThrow(/secret-value/);
  });
});
