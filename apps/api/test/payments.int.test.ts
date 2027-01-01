import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { paymentClient, paymentScenarios } from '../src/testing/payment-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(6);
paymentScenarios(world);

/** Only a real database can show this: requests at the same moment. */
describe('at the same moment', () => {
  const { paying, bill, sibling, pay, invoice, balance, person } = paymentClient(world);

  it('five taps with one key give one receipt', async () => {
    const at = await paying();
    await bill(at);
    const key = randomUUID();
    const taps = await Promise.all(
      Array.from({ length: 5 }, () => pay(at.cookie, [at.studentId], 300_000, {}, key)),
    );
    expect(taps.map(({ status }) => status)).toEqual([201, 201, 201, 201, 201]);
    expect(new Set(taps.map(({ body }) => body.receiptNo))).toEqual(new Set(['REC-0001']));
    expect((await balance(at.cookie, at.studentId)).owedPaisa).toBe(200_000);
  });

  it('two staff members never pay an invoice twice', async () => {
    const at = await paying();
    const brother = await sibling(at);
    const id = await bill(at);
    const accountant = await person(at.id, 'accountant');
    // In both orders, which would block each other without one order of locks.
    const both = await Promise.all([
      pay(at.cookie, [at.studentId, brother.studentId], 400_000),
      pay(accountant.cookie, [brother.studentId, at.studentId], 400_000),
      pay(at.cookie, [at.studentId], 50_000),
    ]);
    expect(both.map(({ status }) => status)).toEqual([201, 201, 201]);
    expect(both.map(({ body }) => body.receiptNo).sort()).toEqual([
      'REC-0001',
      'REC-0002',
      'REC-0003',
    ]);
    expect(await invoice(at.cookie, id)).toMatchObject({
      status: 'paid',
      paidPaisa: 500_000,
      remainingPaisa: 0,
    });
    const advance = [
      (await balance(at.cookie, at.studentId)).advancePaisa,
      (await balance(at.cookie, brother.studentId)).advancePaisa,
    ];
    expect(advance[0]! + advance[1]!).toBe(350_000);
  });
});
