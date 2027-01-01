/** The one contract that every payment gateway follows. Nothing else knows a gateway. */

/** What a gateway can say about a payment. */
export const GATEWAY_STATUSES = ['pending', 'paid', 'failed', 'expired'] as const;
export type GatewayStatus = (typeof GATEWAY_STATUSES)[number];

/** The account of an institute at a gateway, with its keys in the clear. Never log it. */
export interface Merchant {
  merchantId: string;
  mode: 'test' | 'live';
  keys: Readonly<Record<string, string>>;
}

export interface PaymentRequest {
  /** Our own number of the attempt. At most 20 capital letters and digits. */
  reference: string;
  amountPaisa: bigint;
  /** Shown to the payer, for example the invoice number. Never a name. */
  description: string;
  /** Where the browser goes afterwards. It proves nothing about the payment. */
  returnUrl: string;
  expiresAt: Date;
}

/** What the gateway knows about one payment. */
export interface GatewayResult {
  reference: string;
  status: GatewayStatus;
  /** The number of the gateway. Every paid payment has one. */
  transactionId: string | null;
  /** What was really paid. It can differ from what was asked. */
  amountPaisa: bigint;
}

/** A callback with a correct signature. */
export interface GatewayEvent extends GatewayResult {
  /** The same each time that the gateway sends this event. */
  eventId: string;
}

/** A request of the gateway, exactly as it came. */
export interface Callback {
  body: Buffer;
  headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface RefundRequest {
  transactionId: string;
  amountPaisa: bigint;
  /** The id of our refund. Sending it again gives nothing back twice. */
  reference: string;
}

/** Every method fails with a GatewayError and with nothing else. */
export interface PaymentProvider {
  /** As stored in the merchant account and with every payment. */
  readonly name: string;
  /** The keys that an institute has to enter. */
  readonly keyNames: readonly string[];
  createPayment(merchant: Merchant, request: PaymentRequest): Promise<{ redirectUrl: string }>;
  /**
   * The merchant that a callback names, before anything is checked. Use it only to find whose
   * keys check the signature.
   */
  merchantOf(callback: Callback): string | null;
  verifyCallback(merchant: Merchant, callback: Callback): GatewayEvent;
  inquireStatus(merchant: Merchant, reference: string): Promise<GatewayResult>;
  refund(merchant: Merchant, refund: RefundRequest): Promise<{ transactionId: string }>;
}

const MESSAGES = {
  invalid_signature: 'The signature of the payment gateway is wrong.',
  invalid_message: 'The message of the payment gateway cannot be read.',
  not_found: 'The payment gateway does not know this payment.',
  refused: 'The payment gateway refused the request.',
  unavailable: 'The payment gateway cannot be reached.',
  wrong_keys: 'The keys of the merchant account cannot be used.',
  unknown_gateway: 'This payment gateway is not available.',
} as const;

/** The common errors. The words of a gateway may hold a key, so they are never repeated. */
export class GatewayError extends Error {
  /** Only this one can go away by itself. */
  readonly retry: boolean;

  constructor(readonly code: keyof typeof MESSAGES) {
    super(MESSAGES[code]);
    this.name = 'GatewayError';
    this.retry = code === 'unavailable';
  }
}

/** The gateways of this process. A new gateway is added to this list and nowhere else. */
export class PaymentProviders {
  private readonly providers = new Map<string, PaymentProvider>();

  constructor(providers: readonly PaymentProvider[]) {
    for (const provider of providers) {
      if (this.has(provider.name)) throw new Error(`Two gateways are named ${provider.name}.`);
      this.providers.set(provider.name, provider);
    }
  }

  get names(): string[] {
    return [...this.providers.keys()];
  }

  has(name: string): boolean {
    return this.providers.has(name);
  }

  /** The gateway that a merchant account names. */
  get(name: string): PaymentProvider {
    const provider = this.providers.get(name);
    if (!provider) throw new GatewayError('unknown_gateway');
    return provider;
  }
}
