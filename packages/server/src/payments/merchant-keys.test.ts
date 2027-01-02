import { describe, expect, it } from 'vitest';
import { GatewayError } from './provider.js';
import { MerchantKeys } from './merchant-keys.js';

const keys = { salt: 'merchant-salt-value', password: 'merchant-password' };
const owner = { tenantId: '01900000-0000-7000-8000-000000000001', gateway: 'first' };
const vault = new MerchantKeys('unit-test-payment-secret-0123456789abc');

describe('the keys of a merchant', () => {
  it('cannot be read in what is stored, and are different each time', () => {
    const sealed = vault.seal(owner, keys);
    expect(sealed).not.toContain('merchant');
    expect(Buffer.from(sealed, 'base64url').toString('latin1')).not.toContain('merchant');
    expect(vault.seal(owner, keys)).not.toBe(sealed);
    expect(vault.open(owner, sealed)).toEqual(keys);
  });

  it.each([
    ['another secret', new MerchantKeys('another-payment-secret-0123456789abcd'), owner],
    ['another institute', vault, { ...owner, tenantId: '01900000-0000-7000-8000-000000000002' }],
    ['another gateway', vault, { ...owner, gateway: 'second' }],
  ])('cannot be opened with %s', (_, other, asked) => {
    const sealed = vault.seal(owner, keys);
    expect(() => other.open(asked, sealed)).toThrow(GatewayError);
  });
});
