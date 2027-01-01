import type {
  Discount,
  DiscountList,
  Enrollment,
  FeePlan,
  FeePlanList,
  Installments,
  StudentFee,
} from '@ims/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { academicClient, daysFromNow } from './academic-scenarios.js';
import type { InstituteWorld } from './institute-scenarios.js';

/** Calls the API as people who set the fees. */
export function feeClient(world: InstituteWorld) {
  const client = academicClient(world);
  /** An owner with a batch and one student in it. */
  const classroom = async () => {
    const at = await client.school();
    const { body: batch } = await client.addBatch(at);
    const { body: student } = await client.add(at.cookie, at.branchId, 'Ali Raza');
    const { body } = await client.post(
      `batches/${batch.id}/enrollments`,
      { studentId: student.id, startedOn: daysFromNow(-50) },
      at.cookie,
    );
    const enrollment = body as unknown as Enrollment;
    return { ...at, batchId: batch.id, studentId: student.id, enrollmentId: enrollment.id };
  };
  const addPlan = async (cookie: string, plan: object) => {
    const { status, body } = await client.post(
      'fee-plans',
      { amountPaisa: 500_000, startsOn: daysFromNow(-60), ...plan },
      cookie,
    );
    return { status, body: body as unknown as FeePlan & { code?: string } };
  };
  const plans = async (cookie: string, query = '') =>
    (await client.get(`fee-plans${query}`, cookie)).body as FeePlanList;
  const feeOf = async (cookie: string, enrollmentId: string, date?: string) => {
    const query = date ? `?date=${date}` : '';
    const answer = await client.get(`enrollments/${enrollmentId}/fee${query}`, cookie);
    return { status: answer.status, body: answer.body as StudentFee & { code?: string } };
  };
  /** A parent of this child. */
  const parentOf = async (tenantId: string, studentId: string) => {
    const parent = await client.person(tenantId, 'parent');
    await client.inDatabase(tenantId, async (tx) => {
      const { guardianId } = (await tx.studentGuardian.findFirst({
        where: { tenantId, studentId },
      }))!;
      await tx.guardian.updateMany({
        where: { tenantId, id: guardianId },
        data: { userId: parent.userId },
      });
    });
    return parent;
  };
  return { ...client, classroom, addPlan, plans, feeOf, parentOf };
}

export function feePlanScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { classroom, school, addBatch, addPlan, plans, feeOf, parentOf, person, post } =
    feeClient(world);

  describe('fee plans', () => {
    it('give the fee of a student with the items, in paisa', async () => {
      const at = await classroom();
      const items = [
        { kind: 'admission', amountPaisa: 100_000 },
        { kind: 'books', amountPaisa: 75_050 },
      ];
      const { status, body } = await addPlan(at.cookie, { courseId: at.courseId, items });
      expect(status).toBe(201);
      expect(body).toMatchObject({
        course: { id: at.courseId, name: 'Physics' },
        batch: null,
        // An academy charges for the course unless somebody says otherwise.
        frequency: 'course',
        amountPaisa: 500_000,
      });
      expect(body.items).toHaveLength(2);
      const fee = await feeOf(at.cookie, at.enrollmentId);
      expect(fee).toMatchObject({ status: 200, body: { feePlanId: body.id, feePaisa: 500_000 } });
      expect(fee.body.items.map((i) => i.amountPaisa).sort((a, b) => a - b)).toEqual([
        75_050, 100_000,
      ]);
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({
        action: 'fee_plan.create',
        recordId: body.id,
      });
    });

    it('keep the old price for the days before a change', async () => {
      const at = await classroom();
      const { courseId, cookie, enrollmentId } = at;
      await addPlan(cookie, { courseId, frequency: 'monthly' });
      await addPlan(cookie, {
        courseId,
        frequency: 'monthly',
        amountPaisa: 600_000,
        startsOn: daysFromNow(10),
      });
      const on = async (day: number) =>
        (await feeOf(cookie, enrollmentId, daysFromNow(day))).body.feePaisa;
      expect(await on(-60)).toBe(500_000);
      expect(await on(9)).toBe(500_000);
      expect(await on(10)).toBe(600_000);
      expect((await feeOf(cookie, enrollmentId, daysFromNow(-61))).body.code).toBe('NO_FEE_PLAN');
    });

    it('of a batch count before the one of the course', async () => {
      const at = await classroom();
      await addPlan(at.cookie, { batchId: at.batchId, frequency: 'monthly', amountPaisa: 1 });
      await addPlan(at.cookie, { courseId: at.courseId, startsOn: daysFromNow(-1) });
      expect((await feeOf(at.cookie, at.enrollmentId)).body).toMatchObject({
        frequency: 'monthly',
        feePaisa: 1,
      });
      const other = await addBatch(at, { name: 'Evening' });
      expect((await plans(at.cookie, `?batch_id=${other.body.id}`)).data).toEqual([]);
      expect((await plans(at.cookie, `?batch_id=${at.batchId}`)).data).toHaveLength(1);
      expect((await plans(at.cookie, `?course_id=${at.courseId}`)).data).toHaveLength(2);
    });

    it('are listed a page at a time, the newest first', async () => {
      const at = await school();
      for (const amountPaisa of [1, 2, 3]) {
        await addPlan(at.cookie, { courseId: at.courseId, amountPaisa });
      }
      const first = await plans(at.cookie, '?limit=2');
      expect(first.data.map((p) => p.amountPaisa)).toEqual([3, 2]);
      expect(first.page.hasMore).toBe(true);
      const last = await plans(at.cookie, `?limit=2&cursor=${first.page.nextCursor}`);
      expect(last).toMatchObject({ data: [{ amountPaisa: 1 }], page: { hasMore: false } });
    });

    it('refuse wrong amounts and targets', async () => {
      const at = await school();
      const { courseId, cookie } = at;
      const twice = { kind: 'exam', amountPaisa: 5 };
      for (const wrong of [
        {},
        { courseId, batchId: courseId },
        { courseId, amountPaisa: 0 },
        { courseId, amountPaisa: 10.5 },
        { courseId, amountPaisa: '500' },
        { courseId, amountPaisa: 1_000_000_001 },
        { courseId, frequency: 'weekly' },
        { courseId, items: [twice, twice] },
      ]) {
        expect([wrong, (await addPlan(cookie, wrong)).status]).toEqual([wrong, 400]);
      }
      const unknown = '01900000-0000-7000-8000-000000000009';
      expect((await addPlan(cookie, { courseId: unknown })).body.code).toBe('COURSE_UNKNOWN');
      expect((await addPlan(cookie, { batchId: unknown })).status).toBe(404);
    });

    it('are set by the office and seen by the accountant', async () => {
      const at = await classroom();
      const { id, courseId, batchId, enrollmentId } = at;
      await addPlan(at.cookie, { courseId });
      const accountant = await person(id, 'accountant');
      const teacher = await person(id, 'teacher');
      const parent = await parentOf(id, at.studentId);
      const stranger = await person(id, 'parent');
      const read = async (cookie: string) => [
        (await post('fee-plans', {}, cookie)).status,
        (await addPlan(cookie, { courseId })).status,
        (await feeOf(cookie, enrollmentId)).status,
      ];
      expect(await read(accountant.cookie)).toEqual([403, 403, 200]);
      expect((await plans(accountant.cookie)).data).toHaveLength(1);
      expect(await read(teacher.cookie)).toEqual([403, 403, 403]);
      expect(await read(parent.cookie)).toEqual([403, 403, 200]);
      expect(await read(stranger.cookie)).toEqual([403, 403, 404]);
      expect(await plans(parent.cookie)).toMatchObject({ code: 'NOT_PERMITTED' });
      expect((await addPlan(at.cookie, { batchId })).status).toBe(201);
    });

    it('stay inside the institute and the branch', async () => {
      const at = await classroom();
      const other = await classroom();
      await addPlan(at.cookie, { batchId: at.batchId });
      expect((await addPlan(other.cookie, { batchId: at.batchId })).status).toBe(404);
      expect((await addPlan(other.cookie, { courseId: at.courseId })).status).toBe(422);
      expect((await feeOf(other.cookie, at.enrollmentId)).status).toBe(404);
      expect((await plans(other.cookie)).data).toEqual([]);

      const branch = await post('branches', { name: 'North' }, at.cookie);
      const north = await person(at.id, 'admin', [branch.body['id'] as string]);
      expect((await addPlan(north.cookie, { courseId: at.courseId })).status).toBe(403);
      expect((await addPlan(north.cookie, { batchId: at.batchId })).status).toBe(404);
      expect((await feeOf(north.cookie, at.enrollmentId)).status).toBe(404);
      expect((await plans(north.cookie)).data).toEqual([]);
    });

    it('are closed when the institute has no fees feature', async () => {
      const at = await classroom();
      await world.setFeature(at.id, 'fees', false);
      expect((await addPlan(at.cookie, { courseId: at.courseId })).body.code).toBe(
        'FEATURE_DISABLED',
      );
      expect((await feeOf(at.cookie, at.enrollmentId)).status).toBe(403);
    });
  });
}

export function discountScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { classroom, addBatch, addPlan, feeOf, parentOf, person, post, get } = feeClient(world);

  /** A student who pays Rs 5,000, and an accountant. */
  const withFee = async () => {
    const at = await classroom();
    await addPlan(at.cookie, { courseId: at.courseId, frequency: 'monthly' });
    return { ...at, accountant: await person(at.id, 'accountant') };
  };
  const give = async (cookie: string, enrollmentId: string, more: object = {}) => {
    const wanted = {
      kind: 'percent',
      percent: 20,
      enrollmentId,
      reason: 'Brother is here',
      ...more,
    };
    const { status, body } = await post('discounts', wanted, cookie);
    return { status, body: body as unknown as Discount & { code?: string } };
  };
  const fixed = (amountPaisa: number, more: object = {}) => ({
    kind: 'fixed',
    percent: undefined,
    amountPaisa,
    ...more,
  });
  const decide = async (cookie: string, id: string, verb: string, body: object = {}) => {
    const answer = await post(`discounts/${id}/${verb}`, body, cookie);
    return { status: answer.status, body: answer.body as unknown as Discount & { code?: string } };
  };
  const list = async (cookie: string, query = '') =>
    (await get(`discounts${query}`, cookie)).body as DiscountList;

  describe('discounts', () => {
    it('asked for by an accountant count only after an approval', async () => {
      const { id, cookie, enrollmentId, accountant } = await withFee();
      const asked = await give(accountant.cookie, enrollmentId);
      expect(asked).toMatchObject({ status: 201, body: { status: 'pending', decision: null } });
      expect((await feeOf(cookie, enrollmentId)).body).toMatchObject({
        discounts: [],
        netPaisa: 500_000,
      });
      // Nobody approves the own request without the right.
      for (const verb of ['approve', 'reject']) {
        expect((await decide(accountant.cookie, asked.body.id, verb)).status).toBe(403);
      }
      expect((await feeOf(cookie, enrollmentId)).body.netPaisa).toBe(500_000);

      const approved = await decide(cookie, asked.body.id, 'approve');
      expect(approved).toMatchObject({ status: 200, body: { status: 'approved' } });
      expect((await feeOf(cookie, enrollmentId)).body).toMatchObject({
        feePaisa: 500_000,
        discounts: [{ id: asked.body.id, amountPaisa: 100_000 }],
        discountPaisa: 100_000,
        netPaisa: 400_000,
      });
      expect((await decide(cookie, asked.body.id, 'approve')).body.code).toBe('DISCOUNT_DECIDED');
      const actions = (await world.auditRows(id)).slice(-2);
      expect(actions).toMatchObject([
        { action: 'discount.request', actorUserId: accountant.userId, reason: 'Brother is here' },
        { action: 'discount.approve', recordId: asked.body.id, newValue: { status: 'approved' } },
      ]);
    });

    it('count at once from an owner or admin', async () => {
      const at = await withFee();
      const admin = await person(at.id, 'admin');
      for (const [cookie, net] of [
        [at.cookie, 450_000],
        [admin.cookie, 400_000],
      ] as const) {
        const { status, body } = await give(cookie, at.enrollmentId, fixed(50_000));
        expect({ status, now: body.status }).toEqual({ status: 201, now: 'approved' });
        expect((await feeOf(at.cookie, at.enrollmentId)).body.netPaisa).toBe(net);
      }
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({ action: 'discount.create' });
    });

    it('have no effect when they are rejected, and the reason is kept', async () => {
      const { id, cookie, enrollmentId, accountant } = await withFee();
      const { body } = await give(accountant.cookie, enrollmentId);
      expect((await decide(cookie, body.id, 'reject')).status).toBe(400);
      const note = 'The brother has left';
      expect((await decide(cookie, body.id, 'reject', { note })).body).toMatchObject({
        status: 'rejected',
        decision: { note },
      });
      expect((await decide(cookie, body.id, 'approve')).body.code).toBe('DISCOUNT_DECIDED');
      expect((await feeOf(cookie, enrollmentId)).body.netPaisa).toBe(500_000);
      expect((await world.auditRows(id)).at(-1)).toMatchObject({ action: 'discount.reject' });
    });

    it('go on with the student after a transfer, until the office ends them', async () => {
      const at = await withFee();
      const { id, cookie, enrollmentId, accountant } = at;
      const ended = { startsOn: daysFromNow(-20), endsOn: daysFromNow(-10) };
      await give(cookie, enrollmentId, ended);
      await give(cookie, enrollmentId);
      await give(cookie, enrollmentId, { percent: 5, startsOn: daysFromNow(9) });
      const asked = await give(accountant.cookie, enrollmentId, fixed(50_000));
      const { body: evening } = await addBatch(at, { name: 'Evening' });
      const moved = await post(
        `enrollments/${enrollmentId}/transfer`,
        { batchId: evening.id, reason: 'Better time' },
        cookie,
      );
      const now = moved.body['id'] as string;
      const { data } = await list(cookie, `?enrollment_id=${now}`);
      expect(data.reverse()).toMatchObject([
        { percent: 20, status: 'approved', startsOn: daysFromNow(0), endsOn: daysFromNow(200) },
        { percent: 5, status: 'approved', startsOn: daysFromNow(9) },
        { amountPaisa: 50_000, status: 'pending', requestedBy: asked.body.requestedBy },
      ]);
      expect((await feeOf(cookie, now)).body.netPaisa).toBe(400_000);
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'enrollment.transfer',
        newValue: { discounts: data.map((one) => one.id) },
      });
      // The request goes on with the new batch only.
      expect((await decide(cookie, asked.body.id, 'approve')).body.code).toBe('DISCOUNT_DECIDED');
      const [running, later, waiting] = data;
      expect((await decide(cookie, waiting!.id, 'end')).body.code).toBe('DISCOUNT_NOT_RUNNING');
      expect((await decide(cookie, waiting!.id, 'approve')).status).toBe(200);
      expect((await feeOf(cookie, now)).body.netPaisa).toBe(350_000);

      expect((await decide(accountant.cookie, running!.id, 'end')).status).toBe(403);
      const other = await withFee();
      expect((await decide(other.cookie, running!.id, 'end')).status).toBe(404);
      expect(await decide(cookie, running!.id, 'end')).toMatchObject({
        status: 200,
        body: { status: 'approved', endsOn: daysFromNow(-1) },
      });
      expect((await decide(cookie, later!.id, 'end')).body.endsOn).toBe(daysFromNow(8));
      expect((await feeOf(cookie, now)).body.netPaisa).toBe(450_000);
      expect((await feeOf(cookie, now, daysFromNow(9))).body.netPaisa).toBe(450_000);
      expect((await decide(cookie, running!.id, 'end')).body.code).toBe('DISCOUNT_NOT_RUNNING');
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'discount.end',
        oldValue: { endsOn: daysFromNow(200) },
      });
    });

    it('count from the first day to the last day', async () => {
      const { cookie, enrollmentId } = await withFee();
      const dates = { startsOn: daysFromNow(2), endsOn: daysFromNow(4) };
      expect((await give(cookie, enrollmentId, dates)).body).toMatchObject(dates);
      const nets = [];
      for (const day of [1, 2, 4, 5]) {
        nets.push((await feeOf(cookie, enrollmentId, daysFromNow(day))).body.netPaisa);
      }
      expect(nets).toEqual([500_000, 400_000, 400_000, 500_000]);
      // Without dates: from today to the end of the session.
      expect((await give(cookie, enrollmentId)).body).toMatchObject({
        startsOn: daysFromNow(0),
        endsOn: daysFromNow(200),
      });
    });

    it('are never larger than the fee, alone or together', async () => {
      const { cookie, enrollmentId, accountant, courseId } = await withFee();
      const code = async (more: object, by = cookie) =>
        (await give(by, enrollmentId, more)).body.code;
      expect(await code(fixed(500_001))).toBe('DISCOUNT_TOO_LARGE');
      expect(await code(fixed(500_001), accountant.cookie)).toBe('DISCOUNT_TOO_LARGE');
      const [one, two] = [
        await give(accountant.cookie, enrollmentId, fixed(300_000)),
        await give(accountant.cookie, enrollmentId, fixed(300_000)),
      ];
      const answers = await Promise.all(
        [one, two].map(({ body }) => decide(cookie, body.id, 'approve')),
      );
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 422]);
      expect(await code({ percent: 41 })).toBe('DISCOUNT_TOO_LARGE');
      expect(await code({ percent: 40 })).toBeUndefined();
      // A later fee that is lower: the days with the lower fee count too.
      await addPlan(cookie, { courseId, amountPaisa: 100_000, startsOn: daysFromNow(50) });
      expect((await feeOf(cookie, enrollmentId, daysFromNow(50))).body.netPaisa).toBe(0);
    });

    it('look at a fee that falls later', async () => {
      const { cookie, enrollmentId, courseId } = await withFee();
      await addPlan(cookie, { courseId, amountPaisa: 100_000, startsOn: daysFromNow(50) });
      expect((await give(cookie, enrollmentId, fixed(200_000))).body.code).toBe(
        'DISCOUNT_TOO_LARGE',
      );
      const ends = { endsOn: daysFromNow(49) };
      expect((await give(cookie, enrollmentId, fixed(200_000, ends))).status).toBe(201);
    });

    it('refuse wrong input, and a student without a fee or batch', async () => {
      const at = await withFee();
      const { cookie, enrollmentId } = at;
      for (const wrong of [
        { percent: 0 },
        { percent: 101 },
        { percent: 12.5 },
        { amountPaisa: 5 },
        { kind: 'fixed', percent: undefined },
        { reason: '' },
        { status: 'approved' },
      ]) {
        expect([wrong, (await give(cookie, enrollmentId, wrong)).status]).toEqual([wrong, 400]);
      }
      for (const dates of [{ startsOn: daysFromNow(-51) }, { endsOn: daysFromNow(-1) }]) {
        expect((await give(cookie, enrollmentId, dates)).body.code).toBe('DISCOUNT_DATES');
      }
      const free = await classroom();
      expect((await give(free.cookie, free.enrollmentId)).body.code).toBe('NO_FEE_PLAN');
      await post(`enrollments/${enrollmentId}/leave`, { reason: 'Moved away' }, cookie);
      expect((await give(cookie, enrollmentId)).body.code).toBe('ENROLLMENT_ENDED');
    });

    it('stay inside the institute, the branch and the office', async () => {
      const at = await withFee();
      const { body } = await give(at.accountant.cookie, at.enrollmentId);
      const other = await withFee();
      const branch = await post('branches', { name: 'North' }, at.cookie);
      const northId = branch.body['id'] as string;
      const north = await person(at.id, 'admin', [northId]);
      for (const { cookie } of [other, north]) {
        expect((await give(cookie, at.enrollmentId)).status).toBe(404);
        expect((await decide(cookie, body.id, 'approve')).status).toBe(404);
        expect((await list(cookie)).data).toEqual([]);
      }
      const teacher = await person(at.id, 'teacher');
      const parent = await parentOf(at.id, at.studentId);
      for (const { cookie } of [teacher, parent]) {
        expect((await give(cookie, at.enrollmentId)).status).toBe(403);
        expect((await decide(cookie, body.id, 'approve')).status).toBe(403);
        expect(await list(cookie)).toMatchObject({ code: 'NOT_PERMITTED' });
      }
      expect((await list(at.accountant.cookie, '?status=pending')).data).toMatchObject([
        { id: body.id, student: { name: 'Ali Raza' }, percent: 20 },
      ]);
      expect((await list(at.cookie, '?status=approved')).data).toEqual([]);
      expect((await list(at.cookie, `?branch_id=${northId}`)).data).toEqual([]);
      expect((await list(at.cookie, `?enrollment_id=${at.enrollmentId}`)).data).toHaveLength(1);
    });
  });
}

export function installmentScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { classroom, addPlan, parentOf, person, post, put, get, inDatabase } = feeClient(world);

  /** A student whose course costs Rs 10,000. */
  const withFee = async (amountPaisa = 1_000_000, frequency = 'course') => {
    const at = await classroom();
    await addPlan(at.cookie, { courseId: at.courseId, amountPaisa, frequency });
    return at;
  };
  const due = (...days: number[]) => days.map((day) => ({ dueDate: daysFromNow(day) }));
  const split = async (cookie: string, id: string, parts: object[]) => {
    const { status, body } = await put(`enrollments/${id}/installments`, { parts }, cookie);
    return { status, body: body as unknown as Installments & { code?: string } };
  };
  const read = async (cookie: string, id: string) => {
    const answer = await get(`enrollments/${id}/installments`, cookie);
    return { status: answer.status, body: answer.body as Installments };
  };
  const amounts = ({ body }: { body: Installments }) => body.parts.map((p) => p.amountPaisa);
  /** As story 21 will do when the money arrives. */
  const pay = (tenantId: string, id: string) =>
    inDatabase(tenantId, (tx) =>
      tx.installment.updateMany({ where: { tenantId, id }, data: { paidAt: new Date() } }),
    );

  describe('installments', () => {
    it('add up to the exact fee when it cannot be divided', async () => {
      const at = await withFee();
      const { status, body } = await split(at.cookie, at.enrollmentId, due(60, 0, 30));
      expect(status).toBe(200);
      expect(body).toMatchObject({
        totalPaisa: 1_000_000,
        paidPaisa: 0,
        remainingPaisa: 1_000_000,
        parts: [
          { number: 1, dueDate: daysFromNow(0), amountPaisa: 333_334, status: 'unpaid' },
          { number: 2, dueDate: daysFromNow(30), amountPaisa: 333_333 },
          { number: 3, dueDate: daysFromNow(60), amountPaisa: 333_333 },
        ],
      });
      expect((await read(at.cookie, at.enrollmentId)).body).toEqual(body);
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({
        action: 'enrollment.set_installments',
        recordId: at.enrollmentId,
      });
    });

    it('take own amounts only when they add up', async () => {
      const { cookie, enrollmentId } = await withFee();
      const parts = (...all: number[]) =>
        due(...all.map((_, i) => i * 30)).map((p, i) => ({ ...p, amountPaisa: all[i] }));
      const wrong = await split(cookie, enrollmentId, parts(500_000, 499_999));
      expect(wrong).toMatchObject({ status: 422, body: { code: 'WRONG_TOTAL' } });
      expect((await read(cookie, enrollmentId)).body.parts).toEqual([]);
      expect(amounts(await split(cookie, enrollmentId, parts(700_000, 300_000)))).toEqual([
        700_000, 300_000,
      ]);
    });

    it('show what is paid, and never change a paid part', async () => {
      const at = await withFee();
      const { cookie, enrollmentId } = at;
      const first = (await split(cookie, enrollmentId, due(0, 30, 60))).body.parts[0]!;
      await pay(at.id, first.id);
      expect((await read(cookie, enrollmentId)).body).toMatchObject({
        paidPaisa: 333_334,
        remainingPaisa: 666_666,
        parts: [{ status: 'paid' }, { status: 'unpaid' }, { status: 'unpaid' }],
      });
      const paid = { dueDate: first.dueDate };
      for (const parts of [
        [],
        due(30, 60),
        [
          { ...paid, amountPaisa: 400_000 },
          { ...due(30)[0], amountPaisa: 600_000 },
        ],
      ]) {
        expect((await split(cookie, enrollmentId, parts)).body.code).toBe('INSTALLMENT_FIXED');
      }
      // The rest can be split again, and the sum stays.
      const again = await split(cookie, enrollmentId, [paid, ...due(20, 40, 50, 70)]);
      expect(again.body.parts[0]).toMatchObject({ id: first.id, status: 'paid' });
      expect(amounts(again)).toEqual([333_334, 166_667, 166_667, 166_666, 166_666]);
      expect(again.body.totalPaisa).toBe(1_000_000);
    });

    it('keep the total when the price changes, until the split is removed', async () => {
      const { cookie, enrollmentId, courseId } = await withFee();
      await split(cookie, enrollmentId, due(0, 30));
      await addPlan(cookie, { courseId, amountPaisa: 2_000_000, startsOn: daysFromNow(0) });
      expect((await split(cookie, enrollmentId, due(0, 40))).body.totalPaisa).toBe(1_000_000);
      expect((await split(cookie, enrollmentId, [])).body).toMatchObject({
        totalPaisa: 0,
        parts: [],
      });
      expect((await split(cookie, enrollmentId, due(0, 40))).body.totalPaisa).toBe(2_000_000);
    });

    it('are for a course or semester fee only', async () => {
      const code = async (at: { cookie: string; enrollmentId: string }) =>
        (await split(at.cookie, at.enrollmentId, due(0, 30))).body.code;
      expect(await code(await withFee(5_000, 'monthly'))).toBe('NOT_FOR_MONTHLY');
      expect(await code(await withFee(5_000, 'semester'))).toBeUndefined();
      expect(await code(await classroom())).toBe('NO_FEE_PLAN');
      // One paisa cannot be two parts.
      expect(await code(await withFee(1))).toBe('WRONG_TOTAL');
    });

    it('refuse a wrong list', async () => {
      const { cookie, enrollmentId } = await withFee();
      for (const parts of [
        due(0),
        due(5, 5),
        [{ dueDate: daysFromNow(0), amountPaisa: 1_000_000 }, ...due(5)],
        due(...Array.from({ length: 25 }, (_, i) => i)),
      ]) {
        expect((await split(cookie, enrollmentId, parts)).status).toBe(400);
      }
      expect((await split(cookie, enrollmentId, due(-51, 5))).body.code).toBe('INSTALLMENT_DATES');
      await post(`enrollments/${enrollmentId}/leave`, { reason: 'Moved away' }, cookie);
      expect((await split(cookie, enrollmentId, due(0, 5))).body.code).toBe('ENROLLMENT_ENDED');
    });

    it('are set by the office and seen by the parents of the child', async () => {
      const at = await withFee();
      await split(at.cookie, at.enrollmentId, due(0, 30));
      const branch = await post('branches', { name: 'North' }, at.cookie);
      const people = {
        accountant: await person(at.id, 'accountant'),
        teacher: await person(at.id, 'teacher'),
        parent: await parentOf(at.id, at.studentId),
        stranger: await person(at.id, 'parent'),
        north: await person(at.id, 'admin', [branch.body['id'] as string]),
        otherOwner: await classroom(),
      };
      const answers: Record<string, number[]> = {};
      for (const [name, { cookie }] of Object.entries(people)) {
        answers[name] = [
          (await read(cookie, at.enrollmentId)).status,
          (await split(cookie, at.enrollmentId, due(0, 9))).status,
        ];
      }
      expect(answers).toEqual({
        accountant: [200, 403],
        teacher: [403, 403],
        parent: [200, 403],
        stranger: [404, 403],
        north: [404, 404],
        otherOwner: [404, 404],
      });
      await world.setFeature(at.id, 'installments', false);
      expect((await split(at.cookie, at.enrollmentId, due(0, 9))).body.code).toBe(
        'FEATURE_DISABLED',
      );
    });
  });
}
