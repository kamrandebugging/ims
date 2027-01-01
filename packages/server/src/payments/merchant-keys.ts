import { deriveKey, open, seal } from '../security/secrets.js';
import { GatewayError, type Merchant } from './provider.js';

interface Owner {
  tenantId: string;
  gateway: string;
}

/**
 * Encrypts the gateway keys of the institutes. The secret is a setting of the API and the
 * worker and never in the database. Only the payment code of both makes one of these.
 */
export class MerchantKeys {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = deriveKey(secret, 'merchant-keys');
  }

  seal({ tenantId, gateway }: Owner, keys: Merchant['keys']): string {
    return seal(this.key, JSON.stringify({ tenantId, gateway, keys }));
  }

  /** Keys that were copied to the row of another institute do not open there. */
  open({ tenantId, gateway }: Owner, sealed: string): Merchant['keys'] {
    let found: Owner & Pick<Merchant, 'keys'>;
    try {
      found = JSON.parse(open(this.key, sealed)) as typeof found;
    } catch {
      throw new GatewayError('wrong_keys');
    }
    if (found.tenantId !== tenantId || found.gateway !== gateway) {
      throw new GatewayError('wrong_keys');
    }
    return found.keys;
  }
}
