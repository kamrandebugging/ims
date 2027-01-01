import { messageSchema } from '@ims/contracts';
import { createPrismaClient, type PrismaClient, savePayment, withInstitute } from '@ims/db';
import { deriveKey, open } from '@ims/server';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readEnv } from '../src/env.js';
import { MoneyChecks } from '../src/maintenance/money-checks.js';

const env = readEnv();
const tenantId = randomUUID();
let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(env.DATABASE_URL)));
afterAll(() => db.$disconnect());

it('finds a deliberate error at the next check and tells the owner once', async () => {
  const email = `money-${randomUUID()}@example.test`;
  const at = await withInstitute(db, tenantId, async (tx) => {
    const slug = `test-${tenantId}`;
    await tx.tenant.create({
      data: { id: tenantId, name: 'Test institute', slug, type: 'school' },
    });
    const { id: branchId } = await tx.branch.create({ data: { tenantId, name: 'Main' } });
    const { id: receivedBy } = await tx.user.create({ data: { name: 'Test Owner', email } });
    await tx.membership.create({
      data: { tenantId, userId: receivedBy, role: 'owner', status: 'active', allBranches: true },
    });
    const { id: studentId } = await tx.student.create({
      data: {
        ...{ tenantId, branchId, studentNo: 'A-1', name: 'Ali' },
        dateOfBirth: new Date('2012-01-01'),
      },
    });
    const payment = await savePayment(
      tx,
      {
        ...{ tenantId, branchId, studentId, receivedBy, amountPaisa: 50_000n },
        provider: 'cash',
        paidOn: '2026-05-05',
      },
      { parts: [], advancePaisa: 50_000n },
    );
    return { branchId, studentId, paymentId: payment.id };
  });
  const checks = new MoneyChecks(db, env);
  await checks.check(tenantId, '2026-05-05');
  const read = () =>
    withInstitute(db, tenantId, async (tx) => ({
      results: await tx.moneyCheck.findMany({ orderBy: { day: 'asc' } }),
      messages: await tx.outboxEvent.findMany({ where: { type: 'money.difference' } }),
      audit: await tx.auditLog.findMany({ where: { action: 'money_check.difference' } }),
    }));
  expect(await read()).toMatchObject({
    results: [{ branchId: at.branchId, paymentsPaisa: 50_000n, differenceCount: 0 }],
    messages: [],
  });

  // Somebody writes the ledger twice, past the functions of the application.
  await withInstitute(db, tenantId, async (tx) => {
    const { branchId, paymentId } = at;
    const refund = await tx.refund.create({
      data: {
        ...{ tenantId, branchId, paymentId, amountPaisa: 5n, reason: 'Test' },
        requestedBy: (await tx.membership.findFirstOrThrow()).userId,
      },
    });
    const [one, two] = await tx.account.findMany({ orderBy: { code: 'asc' } });
    const entry = { tenantId, branchId, refundId: refund.id };
    await tx.ledgerEntry.createMany({
      data: [
        { ...entry, accountId: one!.id, debitPaisa: 5n, creditPaisa: 0n },
        { ...entry, accountId: two!.id, debitPaisa: 0n, creditPaisa: 5n },
      ],
    });
  });
  await checks.check(tenantId, '2026-05-06');
  await checks.check(tenantId, '2026-05-06');
  const { results, messages, audit } = await read();
  expect(results[1]).toMatchObject({
    differenceCount: 2,
    differences: [
      { kind: 'branch_ledger', expectedPaisa: 50_000, actualPaisa: 49_995 },
      { kind: 'payment_ledger', sourceId: at.paymentId, label: 'REC-0001' },
    ],
  });
  expect(audit).toHaveLength(1);
  const key = deriveKey(env.MESSAGE_SECRET, 'message');
  const sent = messages.map(({ payload }) =>
    messageSchema.parse(JSON.parse(open(key, (payload as { sealed: string }).sealed))),
  );
  expect(sent).toEqual([
    { to: { email }, template: 'money_difference', values: { day: '2026-05-06', count: '2' } },
  ]);
});
