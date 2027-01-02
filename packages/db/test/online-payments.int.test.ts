import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAttempt,
  createPrismaClient,
  findMerchantInstitute,
  type GatewayAnswer,
  openInvoices,
  type Prisma,
  type PrismaClient,
  savePayment,
  settleAttempt,
  sharePayment,
} from '../src/index.js';
import { type Classroom, classroom, refused } from './support/classroom.js';
import { inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

type Transaction = Prisma.TransactionClient;
type Place = Classroom & {
  invoiceId: string;
  reference: string;
  merchantId: string;
  attempt: () => Promise<Prisma.PaymentAttemptGetPayload<object>>;
  answer: (more?: Partial<GatewayAnswer>) => GatewayAnswer;
};

/** A student who owes Rs 5,000 and started to pay it at a gateway. */
const started = (work: (tx: Transaction, at: Place) => Promise<void>) => {
  const tenantId = randomUUID();
  return inRollback(db, tenantId, async (tx) => {
    const at = await classroom(tx, tenantId);
    const { branchId, enrollmentId } = at;
    const { id: invoiceId } = await tx.invoice.create({
      data: {
        ...{ tenantId, branchId, enrollmentId, invoiceNo: 'INV-1' },
        ...{ period: new Date('2026-05-01'), dueDate: new Date('2026-05-10') },
      },
    });
    await tx.invoiceItem.create({
      data: { tenantId, invoiceId, kind: 'fee', amountPaisa: 500_000n },
    });
    const merchantId = randomUUID();
    const gateway = 'test_gateway';
    const account = await tx.merchantAccount.create({
      data: { tenantId, gateway, mode: 'test', merchantId, keysSealed: 'x' },
    });
    const reference = randomUUID().replaceAll('-', '').slice(0, 20).toUpperCase();
    await createAttempt(tx, {
      ...{ tenantId, invoiceId, reference, provider: gateway, merchantAccountId: account.id },
      amountPaisa: 500_000n,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const attempt = async () => (await tx.paymentAttempt.findFirst({ where: { tenantId } }))!;
    const answer = (more: Partial<GatewayAnswer> = {}): GatewayAnswer => ({
      ...{ reference, status: 'paid', transactionId: `T-${reference}`, amountPaisa: 500_000n },
      ...more,
    });
    await work(tx, { ...at, invoiceId, reference, merchantId, attempt, answer });
    // The rules that are checked at the end of a transaction.
    await tx.$executeRaw`SET CONSTRAINTS ALL IMMEDIATE`;
  });
};
const invoiceStatus = async (tx: Transaction, { tenantId }: Place) =>
  (await tx.invoice.findFirst({ where: { tenantId } }))!.status;
const advance = async (tx: Transaction, { tenantId }: Place) =>
  (await tx.advanceEntry.findMany({ where: { tenantId } })).map((one) => one.amountPaisa);

describe('a payment attempt', () => {
  it('can be followed from its start to the payment', async () => {
    await started(async (tx, at) => {
      const { tenantId } = at;
      expect(await at.attempt()).toMatchObject({ status: 'created', finishedAt: null });
      expect(await tx.outboxEvent.findMany({ where: { tenantId } })).toMatchObject([
        { queue: 'payments', type: 'payment.check', payload: { reference: at.reference } },
      ]);
      expect(await settleAttempt(tx, tenantId, at.answer())).toBe('paid');

      const payment = (await tx.payment.findFirst({ where: { tenantId } }))!;
      expect(payment).toMatchObject({
        ...{ provider: 'test_gateway', providerTxnId: `T-${at.reference}`, receivedBy: null },
        ...{ amountPaisa: 500_000n, receiptNo: 'REC-0001' },
      });
      const attempt = await at.attempt();
      expect(attempt).toMatchObject({
        ...{ status: 'paid', paymentId: payment.id, providerTxnId: payment.providerTxnId },
      });
      expect(attempt.finishedAt).not.toBeNull();
      expect(await invoiceStatus(tx, at)).toBe('paid');
      expect(await tx.auditLog.findFirst({ where: { tenantId } })).toMatchObject({
        ...{ action: 'payment.receive_online', actorType: 'worker', recordId: payment.id },
      });
    });
  });

  it('makes one payment, however often the gateway says so', async () => {
    await started(async (tx, at) => {
      await settleAttempt(tx, at.tenantId, at.answer());
      for (let again = 0; again < 4; again += 1) {
        expect(await settleAttempt(tx, at.tenantId, at.answer())).toBe('unchanged');
      }
      expect(await settleAttempt(tx, at.tenantId, at.answer({ status: 'failed' }))).toBe(
        'unchanged',
      );
      // Money that came a second time is never taken for the first. Somebody has to look.
      const other = at.answer({ transactionId: 'T-other' });
      expect(await settleAttempt(tx, at.tenantId, other)).toBe('other_payment');
      expect(await tx.payment.count({ where: { tenantId: at.tenantId } })).toBe(1);
    });
  });

  it('leaves the rest open when too little was paid', async () => {
    await started(async (tx, at) => {
      await settleAttempt(tx, at.tenantId, at.answer({ amountPaisa: 200_000n }));
      const [open] = await openInvoices(tx, at.tenantId, [at.studentId]);
      expect(open).toMatchObject({ status: 'partial', remainingPaisa: 300_000n });
    });
  });

  it('puts what is too much on the advance, also when cash came first', async () => {
    await started(async (tx, at) => {
      await settleAttempt(tx, at.tenantId, at.answer({ amountPaisa: 620_000n }));
      expect([await invoiceStatus(tx, at), await advance(tx, at)]).toEqual(['paid', [120_000n]]);
    });
    await started(async (tx, at) => {
      const { tenantId, branchId, studentId, userId: receivedBy } = at;
      const shared = sharePayment(500_000n, await openInvoices(tx, tenantId, [studentId]));
      await savePayment(
        tx,
        {
          ...{ tenantId, branchId, studentId, provider: 'cash', receivedBy },
          ...{ amountPaisa: 500_000n, paidOn: '2026-05-05' },
        },
        shared,
      );
      await settleAttempt(tx, tenantId, at.answer());
      expect([await invoiceStatus(tx, at), await advance(tx, at)]).toEqual(['paid', [500_000n]]);
    });
  });

  it('leaves the invoice open when it failed, and still takes money that came later', async () => {
    await started(async (tx, at) => {
      const { tenantId, answer } = at;
      expect(await settleAttempt(tx, tenantId, answer({ status: 'pending' }))).toBe('waiting');
      const failed = answer({ status: 'failed', transactionId: null });
      expect(await settleAttempt(tx, tenantId, failed)).toBe('failed');
      expect(await settleAttempt(tx, tenantId, failed)).toBe('unchanged');
      expect(await invoiceStatus(tx, at)).toBe('unpaid');
      expect(await tx.payment.count({ where: { tenantId } })).toBe(0);
      expect(await settleAttempt(tx, tenantId, answer())).toBe('paid');
    });
  });

  it('is never settled by an answer that proves nothing', async () => {
    await started(async (tx, at) => {
      const { tenantId, answer } = at;
      expect(await settleAttempt(tx, tenantId, answer({ reference: 'OTHER' }))).toBe('unknown');
      for (const wrong of [{ transactionId: null }, { amountPaisa: 0n }]) {
        await expect(settleAttempt(tx, tenantId, answer(wrong))).rejects.toThrow('not complete');
      }
      expect((await at.attempt()).status).toBe('created');
    });
  });
});

describe('the database', () => {
  it('allows only the correct changes of an attempt', async () => {
    await started(async (tx, at) => {
      const set = (status: string) => `UPDATE payment_attempts SET status = '${status}'`;
      await refused(tx, set('unknown'), /cannot go from created to unknown/);
      await refused(tx, set('paid'), /paid_check/);
      await tx.$executeRawUnsafe(set('pending'));
      await refused(tx, set('created'), /cannot go from pending to created/);
      await settleAttempt(tx, at.tenantId, at.answer());
      for (const status of ['created', 'pending', 'failed', 'expired']) {
        await refused(tx, set(status), new RegExp(`cannot go from paid to ${status}`));
      }
      // What was paid stays tied to its payment.
      for (const change of [
        'payment_id = gen_random_uuid()',
        "provider_txn_id = 'X'",
        'finished_at = now()',
      ]) {
        await refused(tx, `UPDATE payment_attempts SET ${change}`, /cannot be changed/);
      }
      for (const change of [
        'amount_paisa = 1',
        "reference = 'X'",
        'invoice_id = gen_random_uuid()',
      ]) {
        await refused(tx, `UPDATE payment_attempts SET ${change}`, /permission denied/);
      }
      for (const table of ['payment_attempts', 'gateway_events']) {
        await refused(tx, `DELETE FROM ${table}`, /permission denied/);
      }
    });
  });

  it('has each gateway transaction once', async () => {
    await started(async (tx, at) => {
      await settleAttempt(tx, at.tenantId, at.answer());
      const copy = `INSERT INTO payments (tenant_id, branch_id, student_id, provider,
          provider_txn_id, receipt_no, amount_paisa, paid_on)
        SELECT tenant_id, branch_id, student_id, provider, provider_txn_id, 'REC-9', 1, paid_on
        FROM payments`;
      await refused(tx, copy, /payments_provider_provider_txn_id_key/);
    });
  });

  it('knows who took cash, and the transaction of everything else', async () => {
    await started(async (tx, at) => {
      await settleAttempt(tx, at.tenantId, at.answer());
      const copy = (provider: string, txn: string, person: string) =>
        `INSERT INTO payments (tenant_id, branch_id, student_id, provider, provider_txn_id,
           received_by, receipt_no, amount_paisa, paid_on)
         SELECT tenant_id, branch_id, student_id, ${provider}, ${txn}, ${person}, 'REC-9', 1, paid_on
         FROM payments`;
      const person = `'${at.userId}'`;
      for (const wrong of [
        copy("'cash'", 'NULL', 'NULL'),
        copy("'cash'", "'T'", person),
        copy('provider', 'NULL', 'NULL'),
        copy('provider', "'T'", person),
      ]) {
        await refused(tx, wrong, /payments_source_check/);
      }
    });
  });

  it('keeps what the gateway sent, once', async () => {
    await started(async (tx, { tenantId, answer }) => {
      const account = (await tx.merchantAccount.findFirst({ where: { tenantId } }))!;
      const { status, transactionId: providerTxnId, amountPaisa, reference } = answer();
      const event = {
        ...{ tenantId, merchantAccountId: account.id, provider: account.gateway, eventId: 'E-1' },
        ...{ body: '{"a": 1}', reference, status, providerTxnId, amountPaisa },
      };
      const save = () => tx.gatewayEvent.createMany({ data: [event], skipDuplicates: true });
      expect([await save(), await save()]).toEqual([{ count: 1 }, { count: 0 }]);
      await refused(tx, "UPDATE gateway_events SET body = 'x'", /permission denied/);
      expect((await tx.gatewayEvent.findFirst({ where: { tenantId } }))!.body).toBe('{"a": 1}');
    });
  });

  it('shows a callback its institute by the merchant, and nothing else', async () => {
    await started(async (tx, at) => {
      await tx.$executeRaw`SELECT set_config('app.merchant_id', ${at.merchantId}, true),
        set_config('app.gateway', 'test_gateway', true)`;
      await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
      const rows = await tx.$queryRaw`SELECT tenant_id, merchant_id FROM merchant_accounts`;
      expect(rows).toEqual([{ tenant_id: at.tenantId, merchant_id: at.merchantId }]);
      await tx.$executeRaw`SELECT set_config('app.gateway', 'other', true)`;
      expect(await tx.$queryRaw`SELECT tenant_id FROM merchant_accounts`).toEqual([]);
      await refused(tx, 'SELECT keys_sealed FROM merchant_accounts', /permission denied/);
      await tx.$executeRaw`RESET ROLE`;
    });
    expect(await findMerchantInstitute(db, 'test_gateway', randomUUID())).toBeNull();
  });
});
