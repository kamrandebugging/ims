import { Inject, Injectable } from '@nestjs/common';
import { createAttempt, type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { GatewayError, MerchantKeys, PaymentProviders } from '@ims/server';
import { randomBytes } from 'node:crypto';
import { chooseGateway, gatewayUnavailable, invoiceNotOpen, paymentsNotReady } from './errors.js';
import { PaymentLinksService } from './payment-links.service.js';

const MINUTE = 60_000;
/** How long the payer has on the page of the gateway. */
const PAYING = 60 * MINUTE;

/** Without 0, 1, I and O, so that people can read a number to each other. 32 signs. */
const SIGNS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** 20 signs, the most that a gateway takes. It cannot be guessed and never comes twice. */
const newReference = () => `IMS${Array.from(randomBytes(17), (byte) => SIGNS[byte % 32]).join('')}`;

/** Sends a family to the gateway. What is paid is decided later, by the worker. */
@Injectable()
export class OnlinePaymentsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(PaymentProviders) private readonly providers: PaymentProviders,
    @Inject(MerchantKeys) private readonly keys: MerchantKeys,
    @Inject(PaymentLinksService) private readonly links: PaymentLinksService,
  ) {}

  /** The amount comes from the invoice, never from the browser. */
  async start(
    token: string,
    { gateway, returnUrl }: { gateway?: string | undefined; returnUrl: string },
  ): Promise<{ redirectUrl: string; reference: string }> {
    const { tenantId, invoiceId, invoiceNo, amountPaisa } = await this.links.open(token);
    if (amountPaisa <= 0n) throw invoiceNotOpen();
    const reference = newReference();
    const expiresAt = new Date(Date.now() + PAYING);

    const account = await withInstitute(this.db, tenantId, async (tx) => {
      const chosen = await this.account(tx, tenantId, gateway);
      await createAttempt(tx, {
        ...{ tenantId, invoiceId, reference, amountPaisa, expiresAt },
        provider: chosen.gateway,
        merchantAccountId: chosen.id,
      });
      return chosen;
    });

    const { mode, merchantId } = account;
    try {
      const merchant = {
        merchantId,
        mode: mode as 'test' | 'live',
        keys: this.keys.open({ tenantId, gateway: account.gateway }, account.keysSealed),
      };
      const { redirectUrl } = await this.providers.get(account.gateway).createPayment(merchant, {
        ...{ reference, amountPaisa, returnUrl, expiresAt },
        description: invoiceNo,
      });
      await this.change(tenantId, reference, { status: 'pending', startedAt: new Date() });
      return { redirectUrl, reference };
    } catch (error) {
      if (!(error instanceof GatewayError)) throw error;
      // A gateway that did not answer may have the payment, so the worker still asks it.
      if (!error.retry) {
        await this.change(tenantId, reference, { status: 'failed', finishedAt: new Date() });
      }
      throw gatewayUnavailable();
    }
  }

  private async account(
    tx: Prisma.TransactionClient,
    tenantId: string,
    gateway: string | undefined,
  ) {
    const accounts = await tx.merchantAccount.findMany({
      where: { tenantId, status: 'active', gateway: { in: this.providers.names } },
    });
    const wanted = gateway ? accounts.filter((one) => one.gateway === gateway) : accounts;
    const [first] = wanted;
    if (!first) throw paymentsNotReady();
    if (wanted.length > 1) throw chooseGateway();
    return first;
  }

  /** Only while nothing else has happened: a callback can be faster than this answer. */
  private async change(
    tenantId: string,
    reference: string,
    data: Prisma.PaymentAttemptUpdateManyMutationInput,
  ): Promise<void> {
    await withInstitute(this.db, tenantId, (tx) =>
      tx.paymentAttempt.updateMany({ where: { tenantId, reference, status: 'created' }, data }),
    );
  }
}
