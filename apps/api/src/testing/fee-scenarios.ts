import type { Enrollment, FeePlan, FeePlanList, StudentFee } from '@ims/contracts';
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
