import { type GatewayAnswer, type Prisma, type PrismaClient, settleAttempt } from '@ims/db';
import { GatewayError, type MerchantKeys, type PaymentProviders } from '@ims/server';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { z } from 'zod';
import { type InstituteJob, instituteProcessor } from '../queue/institute-processor.js';

type Attempt = Prisma.PaymentAttemptGetPayload<object>;
type EventRow = Prisma.GatewayEventGetPayload<object>;

const checkSchema = z.object({ reference: z.string().min(1) });
const callbackSchema = z.object({ gatewayEventId: z.uuid() });

/** A payment that was made in the last second may reach the gateway's books a little later. */
const GRACE = 15 * 60_000;

const unknownJob = () => new UnrecoverableError('This job names no payment.');

/**
 * Settles online payments. Whatever started the job, our server asks the gateway itself, and
 * only that answer counts. The queue tries a payment that still waits again every 15 minutes
 * for 24 hours. Running a job twice does the same as once.
 */
export function paymentProcessor(
  db: PrismaClient,
  providers: PaymentProviders,
  keys: MerchantKeys,
) {
  const logger = new Logger('Payments');

  /** The answer of the gateway, or null while the payer can still pay. */
  async function ask(job: InstituteJob, attempt: Attempt): Promise<GatewayAnswer | null> {
    const { tenantId } = job.data;
    const { reference, provider, merchantAccountId: id } = attempt;
    const account = (await job.run((tx) =>
      tx.merchantAccount.findFirst({ where: { tenantId, id } }),
    ))!;
    const merchant = {
      merchantId: account.merchantId,
      mode: account.mode as 'test' | 'live',
      keys: keys.open({ tenantId, gateway: provider }, account.keysSealed),
    };
    let answer: GatewayAnswer;
    try {
      answer = await providers.get(provider).inquireStatus(merchant, reference);
    } catch (error) {
      if (!(error instanceof GatewayError) || error.code !== 'not_found') throw error;
      // The payer never got as far as the gateway.
      answer = { reference, status: 'pending', transactionId: null, amountPaisa: 0n };
    }
    if (answer.status !== 'pending') return answer;
    const over = Date.now() > attempt.expiresAt.getTime() + GRACE;
    return over ? { ...answer, status: 'expired' } : null;
  }

  const attemptOf = (job: InstituteJob, reference: string) =>
    job.run((tx) =>
      tx.paymentAttempt.findFirst({ where: { tenantId: job.data.tenantId, reference } }),
    );

  async function check(job: InstituteJob): Promise<void> {
    const parsed = checkSchema.safeParse(job.data.payload);
    const attempt = parsed.success && (await attemptOf(job, parsed.data.reference));
    if (!attempt) throw unknownJob();
    if (attempt.status === 'paid') return;
    const answer = await ask(job, attempt);
    // An error, so that the queue tries again.
    if (!answer) throw new Error(`The payment ${attempt.reference} still waits.`);
    await job.run((tx) => settleAttempt(tx, job.data.tenantId, answer));
  }

  async function callback(job: InstituteJob): Promise<void> {
    const { tenantId } = job.data;
    const parsed = callbackSchema.safeParse(job.data.payload);
    if (!parsed.success) throw unknownJob();
    const where = { tenantId, id: parsed.data.gatewayEventId };
    const event = await job.run((tx) => tx.gatewayEvent.findFirst({ where }));
    const attempt = event && (await attemptOf(job, event.reference));
    if (!attempt) throw unknownJob();
    if (event.outcome) return;
    const mark = (tx: Prisma.TransactionClient, outcome: string) =>
      tx.gatewayEvent.updateMany({ where, data: { outcome, processedAt: new Date() } });

    if (attempt.status === 'paid') {
      await job.run((tx) => mark(tx, again(event, attempt)));
      return;
    }
    const answer = await ask(job, attempt);
    if (!answer) {
      if (event.status === 'paid') throw new Error(`The payment ${event.reference} still waits.`);
      await job.run((tx) => mark(tx, 'waiting'));
      return;
    }
    // Both or neither.
    await job.run(async (tx) => mark(tx, await settleAttempt(tx, tenantId, answer)));
  }

  /** What a callback about a paid attempt means. */
  function again(event: EventRow, { providerTxnId, reference }: Attempt): string {
    if (event.status !== 'paid' || event.providerTxnId === providerTxnId) return 'unchanged';
    logger.error(`The payment ${reference} was paid twice. Somebody has to return the second.`);
    return 'other_payment';
  }

  return instituteProcessor(db, async (job) => {
    const { type } = job.data;
    if (type === 'payment.check') return check(job);
    if (type === 'payment.callback') return callback(job);
    // For the shares of teachers and partners, which do not exist yet.
    if (type === 'payment.refunded') return;
    throw new UnrecoverableError('This job is not known here.');
  });
}
