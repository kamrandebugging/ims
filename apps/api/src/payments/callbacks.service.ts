import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { addOutboxEvent, findMerchantInstitute, PrismaClient, withInstitute } from '@ims/db';
import {
  type Callback,
  GatewayError,
  type GatewayEvent,
  MerchantKeys,
  PaymentProviders,
} from '@ims/server';
import { notFound } from '../auth/errors.js';
import { invalidSignature } from './errors.js';

/** A callback with a correct signature, and whose it is. */
export interface CheckedCallback {
  tenantId: string;
  merchantAccountId: string;
  provider: string;
  /** Exactly what was sent. */
  body: string;
  event: GatewayEvent;
}

@Injectable()
export class CallbacksService {
  private readonly logger = new Logger(CallbacksService.name);

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(PaymentProviders) private readonly providers: PaymentProviders,
    @Inject(MerchantKeys) private readonly keys: MerchantKeys,
  ) {}

  /**
   * Checks the signature with the keys of the merchant that the callback names. The institute
   * comes from our own records. An account that is disabled now still counts, because a
   * payment that has started is always recorded.
   */
  async check(provider: string, callback: Callback): Promise<CheckedCallback> {
    if (!this.providers.has(provider)) throw notFound();
    const gateway = this.providers.get(provider);
    const merchantId = gateway.merchantOf(callback);
    const tenantId = merchantId && (await findMerchantInstitute(this.db, provider, merchantId));
    if (!merchantId || !tenantId) throw this.refused(provider);
    const account = (await withInstitute(this.db, tenantId, (tx) =>
      tx.merchantAccount.findFirst({ where: { tenantId, gateway: provider } }),
    ))!;
    try {
      const keys = this.keys.open({ tenantId, gateway: provider }, account.keysSealed);
      const merchant = { merchantId, mode: account.mode as 'test' | 'live', keys };
      return {
        ...{ tenantId, provider, merchantAccountId: account.id },
        body: callback.body.toString(),
        event: gateway.verifyCallback(merchant, callback),
      };
    } catch (error) {
      if (error instanceof GatewayError) throw this.refused(provider);
      throw error;
    }
  }

  /**
   * Keeps the callback and asks the worker to look. The same event is kept once. The worker
   * asks the gateway before anything counts as paid.
   */
  async save({ tenantId, event, ...callback }: CheckedCallback): Promise<void> {
    const { eventId, reference, status, amountPaisa, transactionId: providerTxnId } = event;
    await withInstitute(this.db, tenantId, async (tx) => {
      const attempt = await tx.paymentAttempt.findFirst({ where: { tenantId, reference } });
      const { count } = await tx.gatewayEvent.createMany({
        data: [
          {
            ...{ tenantId, ...callback, eventId, reference, status, amountPaisa, providerTxnId },
            ...(!attempt && { outcome: 'unknown', processedAt: new Date() }),
          },
        ],
        skipDuplicates: true,
      });
      if (!attempt) {
        this.logger.warn(
          `A callback of ${callback.provider} names a payment that we never started.`,
        );
        return;
      }
      if (count === 0) return;
      const saved = (await tx.gatewayEvent.findFirst({ where: { tenantId, eventId } }))!;
      await addOutboxEvent(tx, {
        queue: 'payments',
        type: 'payment.callback',
        tenantId,
        payload: { gatewayEventId: saved.id },
      });
    });
  }

  private refused(provider: string) {
    this.logger.warn(`A callback of ${provider} was refused: its signature is not correct.`);
    return invalidSignature();
  }
}

type SignedRequest = {
  params: { provider: string };
  headers: Callback['headers'];
  /** Kept by NestJS before the body is read (rawBody in main.ts). */
  rawBody?: Buffer;
  callback?: CheckedCallback;
};

/** Lets a callback in when its signature fits its original bytes. */
@Injectable()
export class CallbackGuard implements CanActivate {
  constructor(@Inject(CallbacksService) private readonly callbacks: CallbacksService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SignedRequest>();
    const { params, headers, rawBody: body = Buffer.alloc(0) } = request;
    request.callback = await this.callbacks.check(params.provider, { body, headers });
    return true;
  }
}
