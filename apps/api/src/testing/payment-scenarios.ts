import {
  addDays,
  type CashPreview,
  type InvoiceDetail,
  type Payment,
  type PaymentList,
  type StudentBalance,
  today,
} from '@ims/contracts';
import { createInvoice, monthBefore, monthOf } from '@ims/db';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { daysFromNow } from './academic-scenarios.js';
import { feeClient } from './fee-scenarios.js';
import type { InstituteWorld } from './institute-scenarios.js';

type Failed = { code?: string };
const now = monthOf(today());
const last = monthBefore(now);

/** Calls the API as people who take money. */
export function paymentClient(world: InstituteWorld) {
  const client = feeClient(world);
  const { classroom, addPlan, post, get, inDatabase, add } = client;

  /** A student who pays Rs 5,000 each month. */
  const paying = async () => {
    const at = await classroom();
    await addPlan(at.cookie, { courseId: at.courseId, frequency: 'monthly' });
    return at;
  };
  type Place = Awaited<ReturnType<typeof paying>>;
  /** As the worker does it. */
  const bill = (at: Place, enrollmentId = at.enrollmentId, period = now) =>
    inDatabase(at.id, async (tx) => {
      const day = period === now ? today() : period;
      const made = await createInvoice(tx, at.id, enrollmentId, { period, day });
      if (!('invoiceId' in made)) throw new Error(made.outcome);
      return made.invoiceId;
    });
  /** A brother in the same batch, with the same parent. */
  const sibling = async (at: Place, name = 'Omar Raza') => {
    const { body: child } = await add(at.cookie, at.branchId, name);
    await inDatabase(at.id, async (tx) => {
      const { guardianId } = (await tx.studentGuardian.findFirst({
        where: { tenantId: at.id, studentId: at.studentId },
      }))!;
      await tx.studentGuardian.updateMany({
        where: { tenantId: at.id, studentId: child.id },
        data: { guardianId },
      });
    });
    const joined = await post(
      `batches/${at.batchId}/enrollments`,
      { studentId: child.id, startedOn: daysFromNow(-50) },
      at.cookie,
    );
    return { studentId: child.id, enrollmentId: joined.body['id'] as string };
  };
  /** A POST with a key. Without one: a new key. */
  const send = async <T = Payment>(
    path: string,
    body: object,
    cookie: string,
    key: string | null = randomUUID(),
  ) => {
    const call = request(world.app().getHttpServer())
      .post(`/api/v1/${path}`)
      .set('x-ims-client', 'web')
      .set('cookie', cookie);
    const answer = await (key === null ? call : call.set('idempotency-key', key)).send(body);
    return { status: answer.status, body: answer.body as T & Failed };
  };
  const pay = (
    cookie: string,
    studentIds: string[],
    amountPaisa: number,
    more = {},
    key?: string,
  ) => send('payments/cash', { studentIds, amountPaisa, ...more }, cookie, key);
  const read = async <T>(cookie: string, path: string) => {
    const answer = await get(path, cookie);
    return { status: answer.status, body: answer.body as T & Failed };
  };
  const invoice = async (cookie: string, id: string) =>
    (await read<InvoiceDetail>(cookie, `invoices/${id}`)).body;
  const balance = async (cookie: string, studentId: string) =>
    (await read<StudentBalance>(cookie, `students/${studentId}/balance`)).body;
  return { ...client, paying, bill, sibling, send, pay, read, invoice, balance };
}

export function paymentScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { paying, classroom, bill, sibling, send, pay, read, invoice, balance, ...client } =
    paymentClient(world);
  const { parentOf, person, post, patch, inDatabase } = client;
  const counted = (tenantId: string) =>
    inDatabase(tenantId, async (tx) => [
      await tx.payment.count({ where: { tenantId } }),
      await tx.paymentAllocation.count({ where: { tenantId } }),
      await tx.idempotencyKey.count({ where: { tenantId } }),
    ]);

  describe('cash', () => {
    it('is saved once with a receipt, however often the button is pressed', async () => {
      const at = await paying();
      const id = await bill(at);
      const accountant = await person(at.id, 'accountant');
      const key = randomUUID();
      const first = await pay(accountant.cookie, [at.studentId], 500_000, {}, key);
      expect(first).toMatchObject({
        status: 201,
        body: {
          receiptNo: 'REC-0001',
          method: 'cash',
          amountPaisa: 500_000,
          paidOn: today(),
          receivedBy: 'Test person',
          branchId: at.branchId,
          students: [{ id: at.studentId, name: 'Ali Raza' }],
          invoices: [{ id, invoiceNo: 'INV-0001', month: now.slice(0, 7), paidPaisa: 500_000 }],
          advancePaisa: 0,
        },
      });
      const again = await pay(accountant.cookie, [at.studentId], 500_000, {}, key);
      expect(again.body).toEqual(first.body);
      expect(await counted(at.id)).toEqual([1, 1, 1]);
      const row = await inDatabase(at.id, (tx) =>
        tx.payment.findFirst({ where: { tenantId: at.id } }),
      );
      expect(row!.receivedBy).toBe(accountant.userId);
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({
        action: 'payment.receive_cash',
        actorUserId: accountant.userId,
        recordId: first.body.id,
      });
      // The key belongs to this request and this person.
      const other = await pay(accountant.cookie, [at.studentId], 400_000, {}, key);
      expect(other).toMatchObject({ status: 422, body: { code: 'IDEMPOTENCY_KEY_REUSED' } });
      expect((await pay(at.cookie, [at.studentId], 100, {}, key)).body.receiptNo).toBe('REC-0002');
    });

    it('needs a key, and a failed request gives its key back', async () => {
      const at = await paying();
      const body = { studentIds: [at.studentId], amountPaisa: 100 };
      for (const key of [null, 'short', 'with a space']) {
        const { status, body: answer } = await send('payments/cash', body, at.cookie, key);
        expect([status, answer.code]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
      }
      const key = randomUUID();
      const wrong = { invoiceIds: [at.id] };
      expect((await pay(at.cookie, [at.studentId], 100, wrong, key)).body.code).toBe(
        'INVOICE_NOT_OPEN',
      );
      expect((await pay(at.cookie, [at.studentId], 100, {}, key)).status).toBe(201);
    });

    it('is refused with a wrong amount, day or student', async () => {
      const at = await paying();
      const ids = [at.studentId];
      for (const wrong of [0, -5, 10.5, 1_000_000_001]) {
        expect((await pay(at.cookie, ids, wrong)).status).toBe(400);
      }
      expect((await pay(at.cookie, [], 100)).status).toBe(400);
      expect((await pay(at.cookie, [at.studentId, at.studentId], 100)).status).toBe(400);
      expect((await pay(at.cookie, [at.id], 100)).status).toBe(404);
      for (const paidOn of [addDays(today(), 1), addDays(today(), -32)]) {
        const { body } = await pay(at.cookie, ids, 100, { paidOn });
        expect(body.code).toBe('PAID_ON_REFUSED');
      }
      const paidOn = addDays(today(), -31);
      expect((await pay(at.cookie, ids, 100, { paidOn })).body.paidOn).toBe(paidOn);
    });

    it('is taken and seen only by the people who may', async () => {
      const at = await paying();
      await bill(at);
      const branch = await post('branches', { name: 'North' }, at.cookie);
      const { body: saved } = await pay(at.cookie, [at.studentId], 100);
      const people = {
        admin: await person(at.id, 'admin'),
        accountant: await person(at.id, 'accountant'),
        north: await person(at.id, 'accountant', [branch.body['id'] as string]),
        teacher: await person(at.id, 'teacher'),
        parent: await parentOf(at.id, at.studentId),
        stranger: await person(at.id, 'parent'),
        otherOwner: await classroom(),
      };
      const seen: Record<string, number[]> = {};
      for (const [name, { cookie }] of Object.entries(people)) {
        const list = await read<PaymentList>(cookie, 'payments');
        seen[name] = [
          (await pay(cookie, [at.studentId], 100)).status,
          (
            await post(
              'payments/cash/preview',
              { studentIds: [at.studentId], amountPaisa: 1 },
              cookie,
            )
          ).status,
          (await read(cookie, `payments/${saved.id}`)).status,
          (await read(cookie, `payments/${saved.id}/receipt`)).status,
          (await read(cookie, `students/${at.studentId}/balance`)).status,
          list.body.data ? Math.min(list.body.data.length, 1) : list.status,
        ];
      }
      // 409: the worker has not made the PDF yet.
      expect(seen).toEqual({
        admin: [201, 200, 200, 409, 200, 1],
        accountant: [201, 200, 200, 409, 200, 1],
        north: [404, 404, 404, 404, 404, 0],
        teacher: [403, 403, 403, 403, 403, 403],
        parent: [403, 403, 200, 409, 200, 1],
        stranger: [403, 403, 404, 404, 404, 0],
        otherOwner: [404, 404, 404, 404, 404, 0],
      });
      await world.setFeature(at.id, 'fees', false);
      expect((await pay(at.cookie, [at.studentId], 100)).body.code).toBe('FEATURE_DISABLED');
    });

    it('is listed by day and student, a page at a time', async () => {
      const at = await paying();
      const other = await sibling(at);
      const yesterday = addDays(today(), -1);
      const { body: one } = await pay(at.cookie, [at.studentId], 100, { paidOn: yesterday });
      const { body: two } = await pay(at.cookie, [other.studentId], 200);
      const ids = async (query: string) => {
        const { body } = await read<PaymentList>(at.cookie, `payments${query}`);
        return [body.data.map(({ id }) => id), body.page.nextCursor];
      };
      expect(await ids('')).toEqual([[two.id, one.id], null]);
      expect(await ids('?limit=1')).toEqual([[two.id], two.id]);
      expect(await ids(`?limit=1&cursor=${two.id}`)).toEqual([[one.id], null]);
      expect(await ids(`?paid_on=${yesterday}`)).toEqual([[one.id], null]);
      expect(await ids(`?student_id=${other.studentId}`)).toEqual([[two.id], null]);
      expect(await ids(`?branch_id=${at.branchId}`)).toEqual([[two.id, one.id], null]);
    });
  });

  describe('the parts of a payment', () => {
    it('go to the oldest invoice first, as the preview shows', async () => {
      const at = await paying();
      // The older one is made later.
      const recent = await bill(at);
      const old = await bill(at, at.enrollmentId, last);
      const wanted = { studentIds: [at.studentId], amountPaisa: 620_050 };
      const answer = await post('payments/cash/preview', wanted, at.cookie);
      const preview = answer.body as unknown as CashPreview;
      expect(preview.invoices.map(({ id }) => id)).toEqual([old, recent]);
      expect(preview).toMatchObject({
        amountPaisa: 620_050,
        advancePaisa: 0,
        invoices: [
          { remainingPaisa: 500_000, paysPaisa: 500_000, leftPaisa: 0, statusAfter: 'paid' },
          { paysPaisa: 120_050, leftPaisa: 379_950, statusAfter: 'partial' },
        ],
      });
      expect(await counted(at.id)).toEqual([0, 0, 0]);
      const { body } = await pay(at.cookie, wanted.studentIds, wanted.amountPaisa);
      expect(body.invoices.map(({ id, paidPaisa }) => [id, paidPaisa])).toEqual(
        preview.invoices.map(({ id, paysPaisa }) => [id, paysPaisa]),
      );
      expect((await invoice(at.cookie, old)).status).toBe('paid');
      expect((await invoice(at.cookie, recent)).status).toBe('partial');
    });

    it('go to the invoice that staff choose, when they want or must', async () => {
      const at = await paying();
      const old = await bill(at, at.enrollmentId, last);
      const chosen = await bill(at);
      const { body } = await pay(at.cookie, [at.studentId], 500_001, { invoiceIds: [chosen] });
      expect(body.invoices.map(({ id, paidPaisa }) => [id, paidPaisa])).toEqual([
        [chosen, 500_000],
        [old, 1],
      ]);
      const paid = await pay(at.cookie, [at.studentId], 5, { invoiceIds: [chosen] });
      expect(paid).toMatchObject({ status: 409, body: { code: 'INVOICE_NOT_OPEN' } });

      const must = await paying();
      await bill(must, must.enrollmentId, last);
      await bill(must);
      await patch('institute', { settings: { paymentOrder: 'chosen_by_staff' } }, must.cookie);
      expect((await pay(must.cookie, [must.studentId], 5)).body.code).toBe('CHOOSE_INVOICE');
      const first = (await balance(must.cookie, must.studentId)).invoices[0]!.id;
      expect((await pay(must.cookie, [must.studentId], 5, { invoiceIds: [first] })).status).toBe(
        201,
      );
    });

    it('can pay for two children of one family, and add up to the payment', async () => {
      const at = await paying();
      const brother = await sibling(at);
      const both = [at.studentId, brother.studentId];
      const mine = await bill(at);
      const his = await bill(at, brother.enrollmentId);
      const { body } = await pay(at.cookie, both, 1_100_000);
      expect(body.students.map(({ id }) => id)).toEqual(both);
      expect(body.invoices.map(({ id }) => id).sort()).toEqual([mine, his].sort());
      const sum = body.invoices.reduce((total, { paidPaisa }) => total + paidPaisa, 0);
      expect([sum, body.advancePaisa]).toEqual([1_000_000, 100_000]);
      expect((await balance(at.cookie, at.studentId)).advancePaisa).toBe(100_000);
      expect((await balance(at.cookie, brother.studentId)).advancePaisa).toBe(0);
      const list = await read<PaymentList>(at.cookie, `payments?student_id=${brother.studentId}`);
      expect(list.body.data).toHaveLength(1);

      // The receipt names both, so it is only for a parent of both.
      const parent = await parentOf(at.id, at.studentId);
      expect((await read(parent.cookie, `payments/${body.id}`)).status).toBe(200);
      const { body: alone } = await client.add(at.cookie, at.branchId, 'Sara Khan');
      const strange = await pay(at.cookie, [at.studentId, alone.id], 100);
      expect(strange).toMatchObject({ status: 422, body: { code: 'NOT_ONE_FAMILY' } });
    });
  });

  describe('a payment that does not match the invoice', () => {
    it('gives the right status and balance for less, exactly and more', async () => {
      const at = await paying();
      const id = await bill(at);
      const state = async () => {
        const { status, paidPaisa, remainingPaisa } = await invoice(at.cookie, id);
        const { owedPaisa, advancePaisa } = await balance(at.cookie, at.studentId);
        return [status, paidPaisa, remainingPaisa, owedPaisa, advancePaisa];
      };
      expect(await state()).toEqual(['unpaid', 0, 500_000, 500_000, 0]);
      await pay(at.cookie, [at.studentId], 199_999);
      expect(await state()).toEqual(['partial', 199_999, 300_001, 300_001, 0]);
      await pay(at.cookie, [at.studentId], 300_001);
      expect(await state()).toEqual(['paid', 500_000, 0, 0, 0]);
      const more = await pay(at.cookie, [at.studentId], 120_000);
      expect(more.body).toMatchObject({ invoices: [], advancePaisa: 120_000 });
      expect(await state()).toEqual(['paid', 500_000, 0, 0, 120_000]);
    });

    it('pays the next invoice from the advance', async () => {
      const at = await paying();
      await pay(at.cookie, [at.studentId], 620_000);
      const first = await bill(at, at.enrollmentId, last);
      expect(await invoice(at.cookie, first)).toMatchObject({
        status: 'paid',
        advanceUsedPaisa: 500_000,
      });
      const second = await bill(at);
      expect(await invoice(at.cookie, second)).toMatchObject({
        status: 'partial',
        advanceUsedPaisa: 120_000,
        paidPaisa: 0,
        remainingPaisa: 380_000,
      });
      expect(await balance(at.cookie, at.studentId)).toMatchObject({
        owedPaisa: 380_000,
        advancePaisa: 0,
        invoices: [{ id: second, month: now.slice(0, 7), remainingPaisa: 380_000 }],
      });
    });

    it('includes the fine of the owner, and never one of the system', async () => {
      const at = await paying();
      await inDatabase(at.id, (tx) =>
        tx.tenantSettings.updateMany({
          where: { tenantId: at.id },
          data: { lateFeePaisa: 20_000n, graceDays: 0 },
        }),
      );
      const id = await bill(at, at.enrollmentId, last);
      const { body } = await pay(at.cookie, [at.studentId], 500_000);
      // Weeks late, and the old settings are still there.
      expect(body.invoices[0]!.paidPaisa).toBe(500_000);
      expect(await invoice(at.cookie, id)).toMatchObject({ totalPaisa: 500_000, status: 'paid' });

      const fined = await bill(at);
      const set = (amountPaisa: number) =>
        client.put(`invoices/${fined}/fine`, { amountPaisa }, at.cookie);
      await set(20_000);
      await pay(at.cookie, [at.studentId], 500_000);
      const open = { totalPaisa: 520_000, status: 'partial', remainingPaisa: 20_000 };
      expect(await invoice(at.cookie, fined)).toMatchObject(open);
      await pay(at.cookie, [at.studentId], 5_000);
      // Not below what the parent has paid. Exactly that makes the invoice paid.
      expect((await set(4_999)).body['code']).toBe('FINE_BELOW_PAID');
      expect((await set(5_000)).body).toMatchObject({ totalPaisa: 505_000, status: 'paid' });
      expect((await set(0)).body['code']).toBe('INVOICE_CLOSED');
    });
  });

  describe('a receipt', () => {
    it('has no address that changes or deletes it', async () => {
      const at = await paying();
      const { body: saved } = await pay(at.cookie, [at.studentId], 100);
      for (const method of ['patch', 'put', 'remove'] as const) {
        const answer = await client[method](`payments/${saved.id}`, { amountPaisa: 1 }, at.cookie);
        expect(answer.status).toBe(404);
      }
      expect((await read(at.cookie, `payments/${saved.id}`)).body).toEqual(saved);
    });

    it('can be opened when its PDF is ready', async () => {
      const at = await paying();
      const { body: saved } = await pay(at.cookie, [at.studentId], 100);
      await inDatabase(at.id, async (tx) => {
        const file = await tx.file.create({
          data: {
            tenantId: at.id,
            purpose: 'receipt',
            contentType: 'application/pdf',
            sizeBytes: 5,
            status: 'ready',
          },
        });
        await tx.payment.updateMany({
          where: { tenantId: at.id, id: saved.id },
          data: { receiptFileId: file.id },
        });
      });
      const parent = await parentOf(at.id, at.studentId);
      const { body } = await read<{ url: string; expiresAt: string }>(
        parent.cookie,
        `payments/${saved.id}/receipt`,
      );
      expect(body.url).toContain(`files/${at.id}/`);
      expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());
    });
  });
}
