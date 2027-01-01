import { describe, expect, it } from 'vitest';
import { createAttempt, settleAttempt } from './online-payments.js';
import { setUp } from './testing/tables.js';

const tenantId = '01900000-0000-7000-8000-000000000001';
const reference = 'REF-1';
const paid = { reference, status: 'paid', transactionId: 'T-1', amountPaisa: 100n } as const;

/** The branches that the database tests cannot tell apart are in test/. */
describe('an online payment', () => {
  const start = async (attempt: object = {}) => {
    const world = setUp({
      paymentAttempt: [],
      enrollment: [{ id: 'e1', tenantId, studentId: 's1' }],
      student: [{ id: 's1', tenantId, branchId: 'b1' }],
      invoice: [{ id: 'i1', tenantId, enrollmentId: 'e1' }],
    });
    await createAttempt(world.tx, {
      ...{ tenantId, invoiceId: 'i1', merchantAccountId: 'm1', provider: 'first', reference },
      ...{ amountPaisa: 100n, expiresAt: new Date() },
    });
    Object.assign(world.all['paymentAttempt']![0]!, {
      status: 'created',
      finishedAt: null,
      ...attempt,
    });
    return world;
  };

  it('is asked about later, whatever happens to this process', async () => {
    const { all } = await start();
    expect(all['outboxEvent']).toMatchObject([
      { queue: 'payments', type: 'payment.check', payload: { reference } },
    ]);
  });

  it('waits for the other payments of the student', async () => {
    const { tx, locked, all } = await start();
    const answer = { ...paid, status: 'expired', transactionId: null } as const;
    expect(await settleAttempt(tx, tenantId, answer)).toBe('expired');
    expect(locked).toEqual(['s1']);
    expect(all['paymentAttempt']![0]!['status']).toBe('expired');
  });

  it('knows when nothing is new, and when somebody has to look', async () => {
    const { tx } = await start({ status: 'paid', providerTxnId: 'T-1' });
    expect(await settleAttempt(tx, tenantId, paid)).toBe('unchanged');
    expect(await settleAttempt(tx, tenantId, { ...paid, transactionId: 'T-2' })).toBe(
      'other_payment',
    );
    expect(await settleAttempt(tx, tenantId, { ...paid, reference: 'other' })).toBe('unknown');
  });
});
