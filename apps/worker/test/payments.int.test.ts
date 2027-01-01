import { createAttempt, createPrismaClient, type PrismaClient, withInstitute } from '@ims/db';
import {
  type GatewayResult,
  MerchantKeys,
  type PaymentProvider,
  PaymentProviders,
} from '@ims/server';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readEnv } from '../src/env.js';
import { PaymentWorker } from '../src/payments/payment.worker.js';
import { JobPublisher } from '../src/queue/job-publisher.js';

const env = readEnv();
// Its own database number, so the test never touches the jobs of a running app.
const redis = new Redis(env.QUEUE_REDIS_URL, { maxRetriesPerRequest: null, db: 7 });
const queue = new Queue('payments', { connection: redis });
const publisher = new JobPublisher(redis);
const GATEWAY = 'test_gateway';
/** What the gateway has in its books. */
const books = new Map<string, GatewayResult>();
const provider = {
  name: GATEWAY,
  inquireStatus: (_: unknown, reference: string) => Promise.resolve(books.get(reference)!),
} as unknown as PaymentProvider;

let db: PrismaClient;
let worker: PaymentWorker;

beforeAll(async () => {
  db = createPrismaClient(env.DATABASE_URL);
  await redis.flushdb();
  worker = new PaymentWorker(db, redis, env, new PaymentProviders([provider]));
  worker.onApplicationBootstrap();
});
beforeEach(() => redis.flushdb());

afterAll(async () => {
  await worker.beforeApplicationShutdown();
  await publisher.onModuleDestroy();
  await queue.close();
  redis.disconnect();
  await db.$disconnect();
});

/** A student who owes Rs 5,000 and is at the gateway. */
async function atTheGateway() {
  const tenantId = randomUUID();
  const reference = `IMS${randomUUID().replaceAll('-', '').slice(0, 17).toUpperCase()}`;
  const account = await withInstitute(db, tenantId, async (tx) => {
    const slug = `test-${tenantId}`;
    await tx.tenant.create({ data: { id: tenantId, name: 'Academy', slug, type: 'academy' } });
    const { id: branchId } = await tx.branch.create({ data: { tenantId, name: 'Main' } });
    const { id: courseId } = await tx.course.create({ data: { tenantId, name: 'Physics' } });
    const dates = { startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31') };
    const session = await tx.academicSession.create({ data: { tenantId, name: 'Now', ...dates } });
    const batch = await tx.batch.create({
      data: {
        ...{ tenantId, branchId, courseId, academicSessionId: session.id },
        ...{ kind: 'batch', name: 'Morning', capacity: 30 },
      },
    });
    const student = await tx.student.create({
      data: { tenantId, branchId, studentNo: 'A-1', name: 'Ali', dateOfBirth: dates.startDate },
    });
    const enrollment = await tx.enrollment.create({
      data: { tenantId, studentId: student.id, batchId: batch.id, startedOn: dates.startDate },
    });
    const invoice = await tx.invoice.create({
      data: {
        ...{ tenantId, branchId, enrollmentId: enrollment.id, invoiceNo: 'INV-1' },
        ...{ period: new Date('2026-05-01'), dueDate: new Date('2026-05-10') },
      },
    });
    await tx.invoiceItem.create({
      data: { tenantId, invoiceId: invoice.id, kind: 'fee', amountPaisa: 500_000n },
    });
    const keysSealed = new MerchantKeys(env.PAYMENT_SECRET).seal(
      { tenantId, gateway: GATEWAY },
      { salt: 'test' },
    );
    const saved = await tx.merchantAccount.create({
      data: { tenantId, gateway: GATEWAY, mode: 'test', merchantId: randomUUID(), keysSealed },
    });
    await createAttempt(tx, {
      ...{ tenantId, invoiceId: invoice.id, merchantAccountId: saved.id, provider: GATEWAY },
      ...{ reference, amountPaisa: 500_000n, expiresAt: new Date(Date.now() + 60_000) },
    });
    return saved;
  });
  const paid = { reference, status: 'paid' as const, transactionId: `T-${reference}` };
  books.set(reference, { ...paid, amountPaisa: 500_000n });
  const event = async (eventId = randomUUID()) => {
    const { id } = await withInstitute(db, tenantId, (tx) =>
      tx.gatewayEvent.create({
        data: {
          ...{ tenantId, merchantAccountId: account.id, provider: GATEWAY, eventId, body: '{}' },
          ...{ reference, status: 'paid', providerTxnId: `T-${reference}`, amountPaisa: 500_000n },
        },
      }),
    );
    return publisher.publish('payments', {
      ...{ eventId: randomUUID(), tenantId, type: 'payment.callback' },
      payload: { gatewayEventId: id },
    });
  };
  const stored = () =>
    withInstitute(db, tenantId, async (tx) => ({
      payments: await tx.payment.findMany({ where: { tenantId } }),
      attempt: (await tx.paymentAttempt.findFirst({ where: { tenantId } }))!,
      invoice: (await tx.invoice.findFirst({ where: { tenantId } }))!,
      events: await tx.gatewayEvent.findMany({ where: { tenantId } }),
      receipts: await tx.outboxEvent.count({ where: { tenantId, type: 'receipt.create' } }),
    }));
  return { tenantId, reference, event, stored };
}
const finished = (count: number) =>
  vi.waitFor(async () => expect(await queue.getCompletedCount()).toBe(count), { timeout: 15_000 });

describe('the payments queue', () => {
  it('saves one payment for five callbacks at the same moment', async () => {
    const at = await atTheGateway();
    await Promise.all(Array.from({ length: 5 }, () => at.event()));
    await finished(5);
    const { payments, attempt, invoice, events, receipts } = await at.stored();
    expect(payments).toMatchObject([
      { provider: GATEWAY, providerTxnId: `T-${at.reference}`, amountPaisa: 500_000n },
    ]);
    expect([attempt.status, invoice.status, receipts]).toEqual(['paid', 'paid', 1]);
    expect(events.map(({ outcome }) => outcome).sort()).toEqual([
      ...['paid', 'unchanged', 'unchanged', 'unchanged', 'unchanged'],
    ]);
  });

  it('finds a payment when no callback comes', async () => {
    const at = await atTheGateway();
    const job = { eventId: randomUUID(), tenantId: at.tenantId, type: 'payment.check' };
    await publisher.publish('payments', { ...job, payload: { reference: at.reference } });
    // The first look is 15 minutes later. This test does not wait for it.
    await vi.waitFor(async () => expect(await queue.getDelayedCount()).toBe(1));
    const [waiting] = await queue.getDelayed();
    expect(waiting!.opts.delay).toBe(15 * 60_000);
    await waiting!.promote();
    await finished(1);
    expect((await at.stored()).invoice.status).toBe('paid');
  });
});
