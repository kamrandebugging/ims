import { describe, expect, it } from 'vitest';
import { refundClient, refundScenarios } from '../src/testing/refund-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(5);
refundScenarios(world);

/** Only a real database can show this: requests at the same moment. */
describe('at the same moment', () => {
  const { paying, bill, pay, ask, confirm, decide, invoice, balance, sides, person } =
    refundClient(world);

  it('two requests together never exceed the payment', async () => {
    const at = await paying();
    const accountant = await person(at.id, 'accountant');
    const { body: payment } = await pay(at.cookie, [at.studentId], 500_000);
    const answers = await Promise.all([
      ask(at.cookie, payment.id, 300_000),
      ask(accountant.cookie, payment.id, 300_000),
      ask(accountant.cookie, payment.id, 300_000),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 422, 422]);
  });

  it('an approval that is pressed twice gives the money back once', async () => {
    const at = await paying();
    const id = await bill(at);
    const { body: payment } = await pay(at.cookie, [at.studentId], 500_000);
    const { body: refund } = await ask(at.cookie, payment.id, 500_000);
    await confirm(at.cookie);
    const answers = await Promise.all([
      decide(at.cookie, refund.id, 'approve'),
      decide(at.cookie, refund.id, 'approve'),
      decide(at.cookie, refund.id, 'reject', { note: 'Not correct' }),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
    const approved = answers.slice(0, 2).some(({ status }) => status === 200);
    expect(await sides(at.cookie, payment.id)).toEqual(
      approved ? { cash: 0, fees: 0, advance: 0 } : { cash: 500_000, fees: -500_000, advance: 0 },
    );
    expect((await invoice(at.cookie, id)).status).toBe(approved ? 'unpaid' : 'paid');
  });

  it('a refund and a payment for one invoice both count', async () => {
    const at = await paying();
    const id = await bill(at);
    const { body: payment } = await pay(at.cookie, [at.studentId], 500_000);
    const { body: refund } = await ask(at.cookie, payment.id, 200_000);
    await confirm(at.cookie);
    await Promise.all([
      decide(at.cookie, refund.id, 'approve'),
      pay(at.cookie, [at.studentId], 50_000),
    ]);
    const { remainingPaisa } = await invoice(at.cookie, id);
    const { advancePaisa } = await balance(at.cookie, at.studentId);
    // Whichever came first, Rs 3,500 are left of the two.
    expect(500_000 - remainingPaisa + advancePaisa).toBe(350_000);
  });
});
