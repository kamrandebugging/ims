import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadEnvFile, readEnv } from './env.js';
import { testEnv } from './test-env.js';

describe('readEnv', () => {
  it('uses the default port', () => {
    expect(readEnv({ ...testEnv, PORT: undefined }).PORT).toBe(3002);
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

describe('message settings', () => {
  it('has no provider unless one is named', () => {
    expect(readEnv(testEnv).MESSAGE_PROVIDER).toBeUndefined();
    expect(readEnv({ ...testEnv, MESSAGE_PROVIDER: 'mock' }).MESSAGE_PROVIDER).toBe('mock');
  });

  it('never allows the mock provider in production', () => {
    expect(() => readEnv({ ...testEnv, NODE_ENV: 'production', MESSAGE_PROVIDER: 'mock' })).toThrow(
      /MESSAGE_PROVIDER/,
    );
  });

  it('refuses a short secret', () => {
    expect(() => readEnv({ ...testEnv, MESSAGE_SECRET: 'short' })).toThrow(/MESSAGE_SECRET/);
    expect(() => readEnv({ ...testEnv, PAYMENT_SECRET: 'short' })).toThrow(/PAYMENT_SECRET/);
  });
});

describe('the mock payment gateway', () => {
  const MOCK_GATEWAY_URL = 'http://localhost:3001/api/v1/mock-gateway';

  it('is off unless its address is set', () => {
    expect(readEnv(testEnv).MOCK_GATEWAY_URL).toBeUndefined();
    for (const address of [MOCK_GATEWAY_URL, `${MOCK_GATEWAY_URL}/`]) {
      const env = readEnv({ ...testEnv, MOCK_GATEWAY_URL: address });
      expect(env.MOCK_GATEWAY_URL).toBe(MOCK_GATEWAY_URL);
    }
  });

  it('never runs in production', () => {
    expect(() => readEnv({ ...testEnv, NODE_ENV: 'production', MOCK_GATEWAY_URL })).toThrow(
      /MOCK_GATEWAY_URL/,
    );
  });
});

describe('loadEnvFile', () => {
  it('reads the file without replacing real variables, and ignores a missing file', () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'ims-env-'));
    const file = path.join(folder, '.env');
    writeFileSync(file, 'IMS_TEST_NEW=from-file\nIMS_TEST_SET=from-file\n');
    process.env.IMS_TEST_SET = 'real';

    loadEnvFile(file);
    loadEnvFile(path.join(folder, 'missing'));

    expect(process.env.IMS_TEST_NEW).toBe('from-file');
    expect(process.env.IMS_TEST_SET).toBe('real');
    delete process.env.IMS_TEST_NEW;
    delete process.env.IMS_TEST_SET;
    rmSync(folder, { recursive: true });
  });
});
