import {
  addDays,
  type Discount,
  type InvoiceDetail,
  type InvoiceJob,
  type InvoiceList,
  today,
} from '@ims/contracts';
import { createInvoice, monthBefore, monthOf } from '@ims/db';
import { beforeEach, describe, expect, it } from 'vitest';
import { daysFromNow } from './academic-scenarios.js';
import { feeClient } from './fee-scenarios.js';
import type { InstituteWorld } from './institute-scenarios.js';

export function invoiceScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { classroom, addPlan, addBatch, parentOf, person, post, put, get, inDatabase } =
    feeClient(world);
  const now = monthOf(today());
  const last = monthBefore(now);

  /** A student who pays Rs 5,000 each month. */
  const paying = async (plan: object = {}) => {
    const at = await classroom();
    await addPlan(at.cookie, { courseId: at.courseId, frequency: 'monthly', ...plan });
    return at;
  };
  /** As the worker does it. */
  const bill = (tenantId: string, enrollmentId: string, period = now, day = today()) =>
    inDatabase(tenantId, async (tx) => {
      const made = await createInvoice(tx, tenantId, enrollmentId, { period, day });
      return 'invoiceId' in made ? made.invoiceId : made.outcome;
    });
  const read = async (cookie: string, id: string) => {
    const answer = await get(`invoices/${id}`, cookie);
    return { status: answer.status, body: answer.body as InvoiceDetail };
  };
  const list = async (cookie: string, query = '') => {
    const answer = await get(`invoices${query}`, cookie);
    return { status: answer.status, body: answer.body as InvoiceList & { code?: string } };
  };
  const ids = async (cookie: string, query = '') =>
    (await list(cookie, query)).body.data.map(({ id }) => id);

  describe('invoices', () => {
    it('can be explained line by line', async () => {
      const at = await paying({ items: [{ kind: 'books', amountPaisa: 75_050 }] });
      const wanted = { kind: 'percent', percent: 20, reason: 'Brother is here' };
      const { enrollmentId } = at;
      await post('discounts', { ...wanted, enrollmentId, startsOn: daysFromNow(-50) }, at.cookie);
      await inDatabase(at.id, (tx) =>
        tx.advanceEntry.create({
          data: { tenantId: at.id, studentId: at.studentId, amountPaisa: 100_000n },
        }),
      );
      const id = await bill(at.id, enrollmentId);
      const { status, body } = await read(at.cookie, id);
      expect(status).toBe(200);
      expect(body).toMatchObject({
        invoiceNo: 'INV-0001',
        student: { name: 'Ali Raza' },
        batch: { id: at.batchId },
        month: now.slice(0, 7),
        status: 'partial',
        totalPaisa: 475_050,
        advanceUsedPaisa: 100_000,
        remainingPaisa: 375_050,
        lines: [
          { kind: 'fee', amountPaisa: 500_000, reason: null },
          { kind: 'discount', amountPaisa: -100_000, reason: 'Brother is here' },
          { kind: 'books', amountPaisa: 75_050, reason: null },
        ],
      });
      expect(body.lines.reduce((sum, { amountPaisa }) => sum + amountPaisa, 0)).toBe(475_050);
      // The note of the office is not for the parents.
      const parent = await parentOf(at.id, at.studentId);
      expect((await read(parent.cookie, id)).body.lines[1]).toMatchObject({ reason: 'Discount.' });
    });

    it('get a fine only from the owner, with the amount that the owner types', async () => {
      const at = await paying();
      const id = await bill(at.id, at.enrollmentId, last);
      const set = async (cookie: string, amountPaisa: unknown) => {
        const answer = await put(`invoices/${id}/fine`, { amountPaisa }, cookie);
        return { status: answer.status, body: answer.body as unknown as InvoiceDetail };
      };
      for (const role of ['admin', 'accountant', 'parent'] as const) {
        expect((await set((await person(at.id, role)).cookie, 20_000)).status).toBe(403);
      }
      expect((await set((await paying()).cookie, 20_000)).status).toBe(404);
      for (const wrong of [-1, 0.5, 10_000_001, '5', null]) {
        expect((await set(at.cookie, wrong)).status).toBe(400);
      }
      expect((await read(at.cookie, id)).body.totalPaisa).toBe(500_000);

      const fee = { kind: 'fee', amountPaisa: 500_000, reason: null };
      const fine = (amountPaisa: number) => ({ kind: 'late_fee', amountPaisa, reason: null });
      for (const [amount, lines] of [
        [20_000, [fee, fine(20_000)]],
        [20_000, [fee, fine(20_000)]],
        [15_000, [fee, fine(15_000)]],
        [0, [fee]],
        [30_000, [fee, fine(30_000)]],
      ] as const) {
        const { status, body } = await set(at.cookie, amount);
        expect(status).toBe(200);
        expect(body).toMatchObject({ lines, totalPaisa: 500_000 + amount, status: 'unpaid' });
      }
      const parent = await parentOf(at.id, at.studentId);
      expect((await read(parent.cookie, id)).body.lines).toEqual([fee, fine(30_000)]);
      // The same amount again is no change.
      const fines = (await world.auditRows(at.id)).filter((r) => r.action === 'invoice.set_fine');
      expect(fines.map(({ oldValue, newValue }) => [oldValue, newValue])).toEqual([
        [{ finePaisa: 0 }, { finePaisa: 20_000 }],
        [{ finePaisa: 20_000 }, { finePaisa: 15_000 }],
        [{ finePaisa: 15_000 }, { finePaisa: 0 }],
        [{ finePaisa: 0 }, { finePaisa: 30_000 }],
      ]);
      expect(fines[0]).toMatchObject({ actorType: 'user', recordId: id });
    });

    it('without an approved discount are for the full fee', async () => {
      const at = await paying();
      const accountant = await person(at.id, 'accountant');
      const wanted = { kind: 'percent', percent: 20, reason: 'Brother is here' };
      const body = { ...wanted, enrollmentId: at.enrollmentId, startsOn: daysFromNow(-50) };
      const asked = await post('discounts', body, accountant.cookie);
      expect((asked.body as unknown as Discount).status).toBe('pending');
      const id = await bill(at.id, at.enrollmentId);
      expect((await read(at.cookie, id)).body.totalPaisa).toBe(500_000);
    });

    it('say that a student joined late in the month', async () => {
      const at = await paying();
      const { studentId } = at;
      for (const [day, percent] of [
        [14, 100],
        [15, 50],
      ] as const) {
        const startedOn = addDays(last, day);
        const { body: batch } = await addBatch(at, { name: `From ${startedOn}` });
        const joined = await post(
          `batches/${batch.id}/enrollments`,
          { studentId, startedOn },
          at.cookie,
        );
        const id = await bill(at.id, joined.body['id'] as string, last);
        expect((await read(at.cookie, id)).body).toMatchObject({
          month: last.slice(0, 7),
          totalPaisa: 5_000 * percent,
          lines: [{ reason: percent === 50 ? 'Joined late in the month: 50% of the fee.' : null }],
        });
      }
    });

    it('do not charge the same month again after a transfer', async () => {
      const at = await paying();
      await bill(at.id, at.enrollmentId);
      const { body: batch } = await addBatch(at, { name: 'Evening' });
      const moved = await post(
        `enrollments/${at.enrollmentId}/transfer`,
        { batchId: batch.id, reason: 'Better time' },
        at.cookie,
      );
      expect(moved.status).toBe(201);
      expect(await bill(at.id, moved.body['id'] as string)).toBe('nothing_due');
    });

    it('keep the installments that they charge', async () => {
      const at = await paying({ frequency: 'course', amountPaisa: 900_000 });
      const split = async (...days: string[]) =>
        put(
          `enrollments/${at.enrollmentId}/installments`,
          { parts: days.map((dueDate) => ({ dueDate })) },
          at.cookie,
        );
      const later = daysFromNow(40);
      await split(today(), later, daysFromNow(80));
      const id = await bill(at.id, at.enrollmentId);
      expect((await read(at.cookie, id)).body.lines).toEqual([
        { kind: 'fee', amountPaisa: 300_000, reason: `Installment of ${today()}.` },
      ]);
      expect((await split(later, daysFromNow(80))).body['code']).toBe('INSTALLMENT_FIXED');
      expect((await split()).body['code']).toBe('INSTALLMENT_FIXED');
      expect((await split(today(), later)).status).toBe(200);

      const whole = await paying({ frequency: 'course' });
      await bill(whole.id, whole.enrollmentId);
      const late = { parts: [{ dueDate: today() }, { dueDate: later }] };
      const answer = await put(
        `enrollments/${whole.enrollmentId}/installments`,
        late,
        whole.cookie,
      );
      expect(answer.body['code']).toBe('FEE_INVOICED');
    });

    it('are listed for the office, a page at a time and by month, status and student', async () => {
      const at = await paying();
      const [old, recent] = [
        await bill(at.id, at.enrollmentId, last),
        await bill(at.id, at.enrollmentId),
      ];
      const { cookie } = at;
      expect(await ids(cookie)).toEqual([recent, old]);
      const first = (await list(cookie, '?limit=1')).body;
      expect(first).toMatchObject({ data: [{ id: recent }], page: { hasMore: true } });
      expect(await ids(cookie, `?limit=1&cursor=${first.page.nextCursor}`)).toEqual([old]);
      expect(await ids(cookie, `?month=${last.slice(0, 7)}`)).toEqual([old]);
      expect(await ids(cookie, '?status=paid')).toEqual([]);
      expect(await ids(cookie, `?status=unpaid&student_id=${at.studentId}`)).toHaveLength(2);
      expect(await ids(cookie, `?student_id=${at.id}`)).toEqual([]);
      expect((await list(cookie, '?month=2027-13')).status).toBe(400);
    });

    it('are seen only by the office of the branch and the parents of the child', async () => {
      const at = await paying();
      const id = await bill(at.id, at.enrollmentId);
      const branch = await post('branches', { name: 'North' }, at.cookie);
      const people = {
        accountant: await person(at.id, 'accountant'),
        parent: await parentOf(at.id, at.studentId),
        stranger: await person(at.id, 'parent'),
        north: await person(at.id, 'admin', [branch.body['id'] as string]),
        otherOwner: await classroom(),
        teacher: await person(at.id, 'teacher'),
      };
      const seen: Record<string, unknown[]> = {};
      for (const [name, { cookie }] of Object.entries(people)) {
        const all = await list(cookie);
        seen[name] = [(await read(cookie, id)).status, all.body.data?.length ?? all.status];
      }
      expect(seen).toEqual({
        accountant: [200, 1],
        parent: [200, 1],
        stranger: [404, 0],
        north: [404, 0],
        otherOwner: [404, 0],
        teacher: [403, 403],
      });
    });
  });

  describe('the job that makes invoices', () => {
    const generate = (cookie: string, body: object = {}) => post('invoices/generate', body, cookie);

    it('starts once for two taps, and shows what came out', async () => {
      const at = await paying();
      const first = await generate(at.cookie);
      expect(first.status).toBe(202);
      const jobId = first.body['jobId'] as string;
      expect((await generate(at.cookie)).body['jobId']).toBe(jobId);
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({
        action: 'invoice.generate',
        recordId: jobId,
      });
      const progress = async () =>
        (await get(`invoices/jobs/${jobId}`, at.cookie)).body as InvoiceJob;
      expect(await progress()).toMatchObject({
        status: 'waiting',
        day: today(),
        branchId: null,
        result: null,
      });
      const skipped = { alreadyThere: 1, withoutPlan: 2, nothingDue: 0 };
      const result = { created: 3, skipped, failed: 0 };
      await inDatabase(at.id, (tx) =>
        tx.job.updateMany({ where: { tenantId: at.id, id: jobId }, data: { result } }),
      );
      expect((await progress()).result).toEqual(result);
      // The jobs of an import have their own address, and another institute sees neither.
      expect((await get(`jobs/${jobId}`, at.cookie)).status).toBe(404);
      const other = await classroom();
      expect((await get(`invoices/jobs/${jobId}`, other.cookie)).status).toBe(404);
    });

    it('is for an owner or admin, in the branches that they see', async () => {
      const at = await paying();
      const branch = await post('branches', { name: 'North' }, at.cookie);
      const northId = branch.body['id'] as string;
      const north = await person(at.id, 'admin', [northId]);
      expect((await generate(north.cookie)).status).toBe(403);
      expect((await generate(north.cookie, { branchId: at.branchId })).status).toBe(404);
      const own = await generate(north.cookie, { branchId: northId });
      expect(own.status).toBe(202);
      const all = await generate(at.cookie);
      const seen = async (started: { body: object }) => {
        const { jobId } = started.body as { jobId: string };
        return (await get(`invoices/jobs/${jobId}`, north.cookie)).status;
      };
      expect([await seen(own), await seen(all)]).toEqual([200, 404]);
      const other = await classroom();
      expect((await generate(other.cookie, { branchId: northId })).status).toBe(404);
      for (const role of ['accountant', 'teacher', 'parent'] as const) {
        const { cookie } = await person(at.id, role);
        expect((await generate(cookie)).status).toBe(403);
      }
      await world.setFeature(at.id, 'fees', false);
      expect((await generate(at.cookie)).body['code']).toBe('FEATURE_DISABLED');
    });
  });
}
