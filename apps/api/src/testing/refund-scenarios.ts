import {
  type Ledger,
  type MoneyCheckList,
  type Payment,
  type Refund,
  type RefundList,
  today,
} from '@ims/contracts';
import { createInvoice, monthBefore, monthOf } from '@ims/db';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { daysFromNow } from './academic-scenarios.js';
import type { InstituteWorld } from './institute-scenarios.js';
import { paymentClient } from './payment-scenarios.js';
import { SIGNUP_PASSWORD } from './signup-scenarios.js';

/** Calls the API as people who give money back. */
export function refundClient(world: InstituteWorld) {
  const client = paymentClient(world);
  const { send, post, read, person } = client;
  const ask = (cookie: string, paymentId: string, amountPaisa: number, key?: string) =>
    send<Refund>(
      `payments/${paymentId}/refunds`,
      { amountPaisa, reason: 'Left the academy' },
      cookie,
      key,
    );
  /** What the owner does before an approval. */
  const confirm = async (cookie: string) => {
    const password = PASSWORD;
    expect((await post('auth/reauthenticate', { password }, cookie)).status).toBe(200);
  };
  const decide = async (cookie: string, id: string, verb: string, body: object = {}) => {
    const answer = await post(`refunds/${id}/${verb}`, body, cookie);
    return { status: answer.status, body: answer.body as unknown as Refund & { code?: string } };
  };
  /** Asked for and approved. */
  const refund = async (cookie: string, paymentId: string, amountPaisa: number) => {
    const { body, status } = await ask(cookie, paymentId, amountPaisa);
    expect(status).toBe(201);
    await confirm(cookie);
    const answer = await decide(cookie, body.id, 'approve');
    expect(answer.status).toBe(200);
    return answer.body;
  };
  const ledger = async (cookie: string, paymentId: string) =>
    (await read<Ledger>(cookie, `payments/${paymentId}/ledger`)).body.data;
  /** What the ledger says that each account holds of a payment. */
  const sides = async (cookie: string, paymentId: string) => {
    const sums = { cash: 0, fees: 0, advance: 0 };
    for (const { account, debitPaisa, creditPaisa } of await ledger(cookie, paymentId)) {
      sums[account] += debitPaisa - creditPaisa;
    }
    return sums;
  };
  return { ...client, person, ask, confirm, decide, refund, ledger, sides };
}

/** The owner of every test institute signed up with it. */
const PASSWORD = SIGNUP_PASSWORD;
const now = monthOf(today());
const last = monthBefore(now);

export function refundScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = refundClient(world);
  const { paying, classroom, bill, sibling, pay, read, invoice, balance, person, parentOf } =
    client;
  const { ask, confirm, decide, refund, ledger, sides, post, inDatabase } = client;

  describe('the ledger', () => {
    it('has both sides of every payment', async () => {
      const at = await paying();
      await bill(at);
      const { body } = await pay(at.cookie, [at.studentId], 620_050);
      const entries = await ledger(at.cookie, body.id);
      expect(entries.map((e) => [e.account, e.debitPaisa, e.creditPaisa])).toEqual([
        ['cash', 620_050, 0],
        ['fees', 0, 500_000],
        ['advance', 0, 120_050],
      ]);
      expect(entries.every((e) => e.branchId === at.branchId && e.reversesId === null)).toBe(true);
    });

    it('moves the advance to the fees when an invoice uses it', async () => {
      const at = await paying();
      await pay(at.cookie, [at.studentId], 620_000);
      const invoiceId = await bill(at);
      const entries = await inDatabase(at.id, (tx) =>
        tx.ledgerEntry.findMany({
          where: { tenantId: at.id, invoiceId },
          orderBy: { debitPaisa: 'desc' },
        }),
      );
      expect(entries.map((e) => [e.debitPaisa, e.creditPaisa])).toEqual([
        [500_000n, 0n],
        [0n, 500_000n],
      ]);
    });
  });

  describe('a refund', () => {
    it('gives nothing back before the owner approves it with the password', async () => {
      const at = await paying();
      const id = await bill(at);
      const accountant = await person(at.id, 'accountant');
      const { body: payment } = await pay(accountant.cookie, [at.studentId], 500_000);
      const key = randomUUID();
      const asked = await ask(accountant.cookie, payment.id, 200_000, key);
      expect(asked).toMatchObject({
        status: 201,
        body: {
          status: 'pending',
          receiptNo: 'REC-0001',
          amountPaisa: 200_000,
          reason: 'Left the academy',
          student: { id: at.studentId },
          decision: null,
        },
      });
      expect((await ask(accountant.cookie, payment.id, 200_000, key)).body).toEqual(asked.body);
      expect((await invoice(at.cookie, id)).status).toBe('paid');
      expect((await read<Payment>(at.cookie, `payments/${payment.id}`)).body.refundedPaisa).toBe(0);

      const { id: refundId } = asked.body;
      const early = await decide(at.cookie, refundId, 'approve');
      expect(early).toMatchObject({ status: 403, body: { code: 'PASSWORD_REQUIRED' } });
      await confirm(at.cookie);
      const done = await decide(at.cookie, refundId, 'approve', { note: 'Checked' });
      expect(done).toMatchObject({
        status: 200,
        body: { status: 'approved', decision: { note: 'Checked' } },
      });
      expect((await decide(at.cookie, refundId, 'approve')).body.code).toBe('REFUND_DECIDED');
      expect((await decide(at.cookie, refundId, 'reject', { note: 'Too late' })).body.code).toBe(
        'REFUND_DECIDED',
      );
      expect(await invoice(at.cookie, id)).toMatchObject({
        status: 'partial',
        paidPaisa: 300_000,
        remainingPaisa: 200_000,
      });
      // The receipt stays as it was.
      expect((await read<Payment>(at.cookie, `payments/${payment.id}`)).body).toEqual({
        ...payment,
        refundedPaisa: 200_000,
      });
      const actions = (await world.auditRows(at.id)).map(({ action }) => action);
      expect(actions.slice(-2)).toEqual(['refund.request', 'refund.approve']);
    });

    it('is never more than what is left of the payment, also with two requests', async () => {
      const at = await paying();
      const { body: payment } = await pay(at.cookie, [at.studentId], 500_000);
      const first = await ask(at.cookie, payment.id, 300_000);
      const second = await ask(at.cookie, payment.id, 200_001);
      expect(second).toMatchObject({ status: 422, body: { code: 'REFUND_TOO_LARGE' } });
      // A request that is rejected takes nothing.
      const answer = await decide(at.cookie, first.body.id, 'reject', { note: 'Not correct' });
      expect(answer.body.status).toBe('rejected');
      await refund(at.cookie, payment.id, 500_000);
      expect((await ask(at.cookie, payment.id, 1)).body.code).toBe('REFUND_TOO_LARGE');
      for (const wrong of [0, -1, 1.5]) {
        expect((await ask(at.cookie, payment.id, wrong)).status).toBe(400);
      }
    });

    it('in full shows the original and the reversing entries', async () => {
      const at = await paying();
      const id = await bill(at);
      const { body: payment } = await pay(at.cookie, [at.studentId], 620_050);
      const { id: refundId } = await refund(at.cookie, payment.id, 620_050);
      const entries = await ledger(at.cookie, payment.id);
      const originals = entries.filter((entry) => entry.refundId === null);
      const reversing = entries.filter((entry) => entry.refundId === refundId);
      expect([originals.length, reversing.length]).toEqual([3, 3]);
      for (const entry of reversing) {
        const original = originals.find((one) => one.id === entry.reversesId)!;
        expect(entry).toMatchObject({
          account: original.account,
          debitPaisa: original.creditPaisa,
          creditPaisa: original.debitPaisa,
        });
      }
      expect(await sides(at.cookie, payment.id)).toEqual({ cash: 0, fees: 0, advance: 0 });
      expect((await invoice(at.cookie, id)).status).toBe('unpaid');
      expect(await balance(at.cookie, at.studentId)).toMatchObject({
        owedPaisa: 500_000,
        advancePaisa: 0,
      });
      const events = await inDatabase(at.id, (tx) =>
        tx.outboxEvent.findMany({ where: { tenantId: at.id, type: 'payment.refunded' } }),
      );
      expect(events).toMatchObject([
        { queue: 'payments', payload: { paymentId: payment.id, refundId } },
      ]);
    });

    it('takes the unused advance first, and then the newest invoice', async () => {
      const at = await paying();
      const old = await bill(at, at.enrollmentId, last);
      const recent = await bill(at);
      const { body: payment } = await pay(at.cookie, [at.studentId], 1_100_000);
      await refund(at.cookie, payment.id, 100_000);
      const state = async () => [
        (await invoice(at.cookie, old)).remainingPaisa,
        (await invoice(at.cookie, recent)).remainingPaisa,
        (await balance(at.cookie, at.studentId)).advancePaisa,
      ];
      expect(await state()).toEqual([0, 0, 0]);
      await refund(at.cookie, payment.id, 600_000);
      expect(await state()).toEqual([100_000, 500_000, 0]);
      expect(await sides(at.cookie, payment.id)).toEqual({
        cash: 400_000,
        fees: -400_000,
        advance: 0,
      });
      // The invoices can be paid again.
      await pay(at.cookie, [at.studentId], 600_000);
      expect(await state()).toEqual([0, 0, 0]);
    });

    it('opens a later invoice again that had used the advance', async () => {
      const at = await paying();
      const first = await bill(at, at.enrollmentId, last);
      const { body: payment } = await pay(at.cookie, [at.studentId], 900_000);
      const second = await bill(at);
      expect((await invoice(at.cookie, second)).advanceUsedPaisa).toBe(400_000);
      await refund(at.cookie, payment.id, 900_000);
      expect(await invoice(at.cookie, second)).toMatchObject({
        status: 'unpaid',
        advanceUsedPaisa: 0,
        remainingPaisa: 500_000,
      });
      expect((await invoice(at.cookie, first)).status).toBe('unpaid');
      expect(await balance(at.cookie, at.studentId)).toMatchObject({
        owedPaisa: 1_000_000,
        advancePaisa: 0,
      });
    });

    it('of one payment for two children opens the invoices of both', async () => {
      const at = await paying();
      const brother = await sibling(at);
      const mine = await bill(at);
      const his = await bill(at, brother.enrollmentId);
      const { body: payment } = await pay(at.cookie, [at.studentId, brother.studentId], 1_000_000);
      await refund(at.cookie, payment.id, 1_000_000);
      for (const id of [mine, his]) {
        expect((await invoice(at.cookie, id)).status).toBe('unpaid');
      }
    });

    it('of a part of a course fee lets that part change again', async () => {
      const at = await classroom();
      await client.addPlan(at.cookie, { courseId: at.courseId, frequency: 'course' });
      const path = `enrollments/${at.enrollmentId}/installments`;
      await client.put(
        path,
        { parts: [{ dueDate: today() }, { dueDate: daysFromNow(40) }] },
        at.cookie,
      );
      await inDatabase(at.id, (tx) =>
        createInvoice(tx, at.id, at.enrollmentId, { period: now, day: today() }),
      );
      const paid = () =>
        inDatabase(at.id, (tx) =>
          tx.installment.count({ where: { tenantId: at.id, paidAt: { not: null } } }),
        );
      const { body: payment } = await pay(at.cookie, [at.studentId], 250_000);
      expect(await paid()).toBe(1);
      await refund(at.cookie, payment.id, 1);
      expect(await paid()).toBe(0);
    });

    it('is asked for by the office, approved by the owner and seen by nobody else', async () => {
      const at = await paying();
      const { body: payment } = await pay(at.cookie, [at.studentId], 500_000);
      const { body: waiting } = await ask(at.cookie, payment.id, 1_000);
      const branch = await post('branches', { name: 'North' }, at.cookie);
      const people = {
        admin: await person(at.id, 'admin'),
        accountant: await person(at.id, 'accountant'),
        north: await person(at.id, 'accountant', [branch.body['id'] as string]),
        teacher: await person(at.id, 'teacher'),
        parent: await parentOf(at.id, at.studentId),
        otherOwner: await classroom(),
      };
      const seen: Record<string, number[]> = {};
      for (const [name, { cookie }] of Object.entries(people)) {
        const list = await read<RefundList>(cookie, 'refunds');
        if (name === 'otherOwner') await confirm(cookie);
        seen[name] = [
          (await ask(cookie, payment.id, 1)).status,
          (await decide(cookie, waiting.id, 'approve')).status,
          (await decide(cookie, waiting.id, 'reject', { note: 'Not correct' })).status,
          (await read(cookie, `payments/${payment.id}/ledger`)).status,
          list.body.data ? Math.min(list.body.data.length, 1) : list.status,
          (await read(cookie, 'money-checks')).status,
        ];
      }
      expect(seen).toEqual({
        admin: [201, 403, 403, 200, 1, 200],
        accountant: [201, 403, 403, 200, 1, 200],
        north: [404, 403, 403, 404, 0, 200],
        teacher: [403, 403, 403, 403, 403, 403],
        parent: [403, 403, 403, 403, 403, 403],
        otherOwner: [404, 404, 404, 404, 0, 200],
      });
      await world.setFeature(at.id, 'fees', false);
      expect((await read(at.cookie, 'refunds')).body.code).toBe('FEATURE_DISABLED');
    });

    it('is listed by status and payment, a page at a time', async () => {
      const at = await paying();
      const { body: payment } = await pay(at.cookie, [at.studentId], 500_000);
      const { id: done } = await refund(at.cookie, payment.id, 5);
      const { body: open } = await ask(at.cookie, payment.id, 6);
      const ids = async (query: string) => {
        const { body } = await read<RefundList>(at.cookie, `refunds${query}`);
        return [body.data.map(({ id }) => id), body.page.nextCursor];
      };
      expect(await ids('')).toEqual([[open.id, done], null]);
      expect(await ids('?status=pending')).toEqual([[open.id], null]);
      expect(await ids('?limit=1')).toEqual([[open.id], open.id]);
      expect(await ids(`?limit=1&cursor=${open.id}`)).toEqual([[done], null]);
      expect(await ids(`?payment_id=${at.id}`)).toEqual([[], null]);
    });
  });

  describe('the results of the daily check', () => {
    it('are shown to the office of the branch', async () => {
      const at = await paying();
      const sums = { refundsPaisa: 0n, allocatedPaisa: 5n, advancePaisa: 0n, ledgerPaisa: 5n };
      const difference = {
        kind: 'payment_parts',
        sourceId: randomUUID(),
        label: 'REC-0001',
        expectedPaisa: 4,
        actualPaisa: 5,
      };
      await inDatabase(at.id, (tx) =>
        tx.moneyCheck.create({
          data: {
            tenantId: at.id,
            branchId: at.branchId,
            day: new Date('2026-12-31'),
            paymentsPaisa: 4n,
            ...sums,
            differenceCount: 1,
            differences: [difference],
          },
        }),
      );
      const { body } = await read<MoneyCheckList>(at.cookie, 'money-checks');
      expect(body).toMatchObject({
        data: [
          {
            branchId: at.branchId,
            day: '2026-12-31',
            paymentsPaisa: 4,
            differenceCount: 1,
            differences: [difference],
          },
        ],
        page: { hasMore: false },
      });
    });
  });
}
