import type { Student, StudentList } from '@ims/contracts';
import type { Prisma } from '@ims/db';
import { beforeEach, describe, expect, it } from 'vitest';
import { admissionClient } from './admission-scenarios.js';
import type { InstituteWorld } from './institute-scenarios.js';
import { newPhone } from './phone.js';

/** Calls the API as people who work with students. */
export function studentClient(world: InstituteWorld) {
  const client = admissionClient(world);
  const guardian = (phone = newPhone()) => ({ name: 'Parent Test', relation: 'father', phone });
  let born = 0;
  const newStudent = (branchId: string, name: string, more: object = {}) => {
    born += 1;
    // Every child has another birthday, so nobody looks like a duplicate.
    const date = new Date(Date.UTC(2000, 0, born)).toISOString().slice(0, 10);
    return { branchId, student: { name, dateOfBirth: date }, guardian: guardian(), ...more };
  };
  const add = async (cookie: string, branchId: string, name: string, more: object = {}) => {
    const { status, body } = await client.post(
      'students',
      newStudent(branchId, name, more),
      cookie,
    );
    return { status, body: body as unknown as Student };
  };
  const list = async (cookie: string, query = '') => {
    const answer = await client.get(`students${query}`, cookie);
    expect([query, answer.status]).toEqual([query, 200]);
    return answer.body as StudentList;
  };
  const names = async (cookie: string, query = '') =>
    (await list(cookie, query)).data.map(({ name }) => name).sort();
  const profile = async (cookie: string, id: string) =>
    (await client.get(`students/${id}`, cookie)).body as Student;

  /** A batch straight in the database. */
  const batch = (tenantId: string, branchId: string, teacherId: string | null = null) =>
    client.inDatabase(tenantId, async (tx) => {
      const course = await tx.course.create({ data: { tenantId, name: `Course ${newPhone()}` } });
      const known = await tx.academicSession.findFirst({ where: { tenantId } });
      const session =
        known ??
        (await tx.academicSession.create({
          data: {
            tenantId,
            name: '2026-27',
            startDate: new Date('2026-04-01'),
            endDate: new Date('2027-03-31'),
          },
        }));
      return tx.batch.create({
        data: {
          tenantId,
          branchId,
          courseId: course.id,
          academicSessionId: session.id,
          kind: 'batch',
          name: 'Morning',
          capacity: 30,
          teacherId,
        },
      });
    });
  const enrol = (
    tenantId: string,
    studentId: string,
    batchId: string,
    more: Partial<Prisma.EnrollmentUncheckedCreateInput> = {},
  ) =>
    client.inDatabase(tenantId, (tx) =>
      tx.enrollment.create({
        data: { tenantId, studentId, batchId, startedOn: new Date('2026-04-01'), ...more },
      }),
    );
  /** A member with their id in the institute. */
  const person = async (
    tenantId: string,
    role: 'admin' | 'teacher' | 'accountant',
    branches: 'all' | string[] = 'all',
  ) => {
    const cookie = await client.member(tenantId, role, branches);
    const { user } = (await client.get('me', cookie)).body as { user: { id: string } };
    const member = await client.inDatabase(tenantId, (tx) =>
      tx.membership.findFirst({ where: { tenantId, userId: user.id } }),
    );
    return { cookie, id: member!.id, userId: user.id };
  };
  return { ...client, guardian, newStudent, add, list, names, profile, batch, enrol, person };
}

export function studentScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { add, list, names, profile, batch, enrol, person, owner, post, patch, get } =
    studentClient(world);

  describe('students', () => {
    it('are added with a number and a guardian, and shown with everything', async () => {
      const { id, branchId, cookie } = await owner();
      const { status, body } = await add(cookie, branchId, 'Ayesha Khan', {
        address: '12 Test Road',
      });
      expect({ status, body }).toMatchObject({
        status: 201,
        body: {
          studentNo: 'A-0001',
          name: 'Ayesha Khan',
          status: 'active',
          branchId,
          guardians: [{ name: 'Parent Test', relation: 'father' }],
          enrollments: [],
          private: { address: '12 Test Road', identityLast4: null, documents: [] },
        },
      });
      expect(await profile(cookie, body.id)).toEqual(body);
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'student.create',
        newValue: { studentNo: 'A-0001' },
      });
    });

    it('are found by part of a name or by number, and filtered', async () => {
      const boss = await owner();
      const south = (await post('branches', { name: 'South' }, boss.cookie)).body['id'] as string;
      const one = (await add(boss.cookie, boss.branchId, 'Muhammad Ali Raza')).body;
      const two = (await add(boss.cookie, south, 'Aliya Noor')).body;
      await add(boss.cookie, south, 'Hamza 100% Test');
      await patch(`students/${two.id}`, { status: 'left' }, boss.cookie);
      const morning = await batch(boss.id, boss.branchId);
      await enrol(boss.id, one.id, morning.id);

      const cases: [string, string[]][] = [
        ['?search=ali', ['Aliya Noor', 'Muhammad Ali Raza']],
        ['?search=I%20RAZ', ['Muhammad Ali Raza']],
        [`?search=${two.studentNo.toLowerCase()}`, ['Aliya Noor']],
        ['?search=%25%25', []],
        ['?search=0%25', ['Hamza 100% Test']],
        ['?search=ali&status=active', ['Muhammad Ali Raza']],
        [`?branch_id=${south}`, ['Aliya Noor', 'Hamza 100% Test']],
        [`?batch_id=${morning.id}`, ['Muhammad Ali Raza']],
      ];
      for (const [query, expected] of cases) {
        expect([query, await names(boss.cookie, query)]).toEqual([query, expected]);
      }
      const first = await list(boss.cookie, '?limit=2');
      expect(first.page.hasMore).toBe(true);
      const rest = await list(boss.cookie, `?limit=2&cursor=${first.page.nextCursor}`);
      expect(rest).toMatchObject({
        data: [{ id: one.id, batches: [{ id: morning.id, name: 'Morning' }] }],
        page: { hasMore: false, nextCursor: null },
      });
      expect((await get('students?limit=101', boss.cookie)).status).toBe(400);
    });

    it('are shown to a teacher only from their own batches, without private details', async () => {
      const boss = await owner();
      const teacher = await person(boss.id, 'teacher');
      const [mine, other] = [
        await batch(boss.id, boss.branchId, teacher.id),
        await batch(boss.id, boss.branchId),
      ];
      const own = (await add(boss.cookie, boss.branchId, 'Own Student')).body;
      const old = (await add(boss.cookie, boss.branchId, 'Old Student')).body;
      const foreign = (await add(boss.cookie, boss.branchId, 'Foreign Student')).body;
      await enrol(boss.id, own.id, mine.id);
      await enrol(boss.id, old.id, mine.id, { status: 'left', endedOn: new Date('2026-05-01') });
      await enrol(boss.id, foreign.id, other.id);

      expect(await names(teacher.cookie)).toEqual(['Own Student']);
      expect(await names(teacher.cookie, '?search=student')).toEqual(['Own Student']);
      expect(await names(teacher.cookie, `?batch_id=${other.id}`)).toEqual([]);
      expect(await profile(teacher.cookie, own.id)).toMatchObject({ id: own.id, private: null });
      for (const { id } of [old, foreign]) {
        expect((await get(`students/${id}`, teacher.cookie)).status).toBe(404);
      }
      expect((await add(teacher.cookie, boss.branchId, 'Not Allowed')).status).toBe(403);
      expect((await patch(`students/${own.id}`, { name: 'No' }, teacher.cookie)).status).toBe(403);
    });

    it('stay inside the branches and the institute', async () => {
      const boss = await owner();
      const south = (await post('branches', { name: 'South' }, boss.cookie)).body['id'] as string;
      const north = (await add(boss.cookie, boss.branchId, 'North Student')).body;
      const hidden = (await add(boss.cookie, south, 'South Student')).body;
      const admin = await person(boss.id, 'admin', [boss.branchId]);
      const accountant = await person(boss.id, 'accountant');

      expect(await names(admin.cookie)).toEqual(['North Student']);
      expect((await add(admin.cookie, south, 'Wrong Branch')).status).toBe(404);
      expect((await patch(`students/${north.id}`, { branchId: south }, admin.cookie)).status).toBe(
        404,
      );
      // An accountant sees everybody, without what only the office needs.
      expect(await names(accountant.cookie)).toEqual(['North Student', 'South Student']);
      expect((await profile(accountant.cookie, north.id)).private).toBeNull();
      for (const cookie of [admin.cookie, (await owner()).cookie]) {
        expect((await get(`students/${hidden.id}`, cookie)).status).toBe(404);
        expect((await patch(`students/${hidden.id}`, { name: 'Taken' }, cookie)).status).toBe(404);
      }
    });

    it('are changed one field at a time, with the old value in the audit log', async () => {
      const { id, branchId, cookie } = await owner();
      const { body } = await add(cookie, branchId, 'Wrong Nmae');
      const changed = await patch(`students/${body.id}`, { name: 'Right Name' }, cookie);
      expect(changed.body).toEqual({ ...body, name: 'Right Name' });
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'student.update',
        oldValue: { name: 'Wrong Nmae' },
        newValue: { name: 'Right Name' },
      });
      for (const wrong of [{}, { studentNo: 'A-9999' }, { dateOfBirth: '2999-01-01' }]) {
        expect((await patch(`students/${body.id}`, wrong, cookie)).status).toBe(400);
      }
    });

    it('that are here already need a reason', async () => {
      const { branchId, cookie } = await owner();
      const student = { name: 'Bilal Khan', dateOfBirth: '2014-02-03' };
      await add(cookie, branchId, '', { student });
      const again = await add(cookie, branchId, '', { student });
      expect(again).toMatchObject({ status: 409, body: { code: 'POSSIBLE_DUPLICATE' } });
      const duplicateReason = 'Another boy with this name';
      const forced = await add(cookie, branchId, '', { student, duplicateReason });
      expect(forced.body.studentNo).toBe('A-0002');
    });
  });
}
