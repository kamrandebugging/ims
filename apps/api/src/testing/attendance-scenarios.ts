import type {
  AttendanceDetail,
  AttendanceSheet,
  AttendanceStatus,
  ClassList,
  Leave,
  LeaveList,
} from '@ims/contracts';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { academicClient, daysFromNow, weekdayOf } from './academic-scenarios.js';
import type { InstituteWorld } from './institute-scenarios.js';
import { newPhone } from './phone.js';

const letter = (i: number) => String.fromCharCode(97 + i);

/** Calls the API as people who mark attendance. */
export function attendanceClient(world: InstituteWorld) {
  const client = academicClient(world);
  const { school, addBatch, person, post, put, patch, get, inDatabase } = client;
  const at9 = { weekday: weekdayOf(daysFromNow(0)), startsAt: '09:00', endsAt: '10:00' };

  /** A batch with a teacher, some students and a class today. */
  const room = async (students = 2, consent = true) => {
    const at = await school();
    const teacher = await person(at.id, 'teacher');
    const { body } = await addBatch(at, { teacherId: teacher.id, times: [at9], capacity: 60 });
    // Straight in the database: a whole class through the API takes too long.
    const { id: tenantId, branchId } = at;
    const ids = () => Array.from({ length: students }, () => randomUUID());
    const [children, guardians, enrollments] = [ids(), ids(), ids()];
    await inDatabase(tenantId, async (tx) => {
      await tx.student.createMany({
        data: children.map((id, i) => ({
          id,
          tenantId,
          branchId,
          studentNo: `T-${i}`,
          name: `${letter(i % 26).toUpperCase()}${letter(Math.floor(i / 26))} Child`,
          dateOfBirth: new Date('2015-01-01'),
        })),
      });
      await tx.guardian.createMany({
        data: guardians.map((id) => ({
          id,
          tenantId,
          name: 'Parent Test',
          phone: newPhone(),
          whatsappConsentedAt: consent ? new Date() : null,
        })),
      });
      await tx.studentGuardian.createMany({
        data: children.map((studentId, i) => ({
          tenantId,
          studentId,
          guardianId: guardians[i]!,
          relation: 'father',
          isMain: true,
        })),
      });
      await tx.enrollment.createMany({
        data: enrollments.map((id, i) => ({
          id,
          tenantId,
          studentId: children[i]!,
          batchId: body.id,
          startedOn: new Date(daysFromNow(-30)),
        })),
      });
    });
    const [today] = ((await get('sessions', at.cookie)).body as ClassList).data;
    return { ...at, teacher, batchId: body.id, enrollments, children, sessionId: today!.id };
  };
  type Room = Awaited<ReturnType<typeof room>>;

  const save = async (
    cookie: string,
    at: Room,
    statuses: AttendanceStatus[],
    id = at.sessionId,
  ) => {
    const records = statuses.map((status, i) => ({ enrollmentId: at.enrollments[i], status }));
    const { status, body } = await put(`sessions/${id}/attendance`, { records }, cookie);
    return { status, body: body as unknown as AttendanceSheet & { code?: string } };
  };
  const sheet = async (cookie: string, id: string) => {
    const answer = await get(`sessions/${id}/attendance`, cookie);
    return { status: answer.status, body: answer.body as AttendanceSheet };
  };
  const marks = ({ students }: AttendanceSheet) => students.map(({ record }) => record?.status);
  /** The messages of one kind that are on their way. */
  const sent = (tenantId: string, type: string) =>
    inDatabase(
      tenantId,
      async (tx) => (await tx.outboxEvent.findMany({ where: { tenantId, type } })).length,
    );
  /** Puts the class of today some days back. */
  const moveBack = (at: Room, days: number) =>
    inDatabase(at.id, (tx) =>
      tx.classSession.updateMany({
        where: { tenantId: at.id, id: at.sessionId },
        data: { date: new Date(daysFromNow(-days)) },
      }),
    );
  /** The parent of a child, who can log in. */
  const parentOf = async (tenantId: string, studentId: string) => {
    const parent = await person(tenantId, 'parent');
    await inDatabase(tenantId, async (tx) => {
      const link = await tx.studentGuardian.findFirst({ where: { tenantId, studentId } });
      const where = { tenantId, id: link!.guardianId };
      await tx.guardian.updateMany({ where, data: { userId: parent.userId } });
    });
    return parent;
  };
  const askLeave = async (cookie: string, studentId: string, from = 0, to = from) => {
    const dates = { fromDate: daysFromNow(from), toDate: daysFromNow(to) };
    const { status, body } = await post(
      'leave-requests',
      { studentId, ...dates, reason: 'A wedding' },
      cookie,
    );
    return { status, body: body as unknown as Leave & { code?: string } };
  };
  const leaves = async (cookie: string, query = '') =>
    ((await get(`leave-requests${query}`, cookie)).body as LeaveList).data;
  const mine = { room, save, sheet, marks, sent, moveBack, parentOf, askLeave, leaves };
  return { ...client, patch, ...mine };
}

export function attendanceScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = attendanceClient(world);
  const { room, save, sheet, marks, sent, moveBack, person, owner, patch, post, inDatabase } =
    client;

  describe('the attendance of a class', () => {
    it('is saved for 40 students in one request, and again without any change', async () => {
      const at = await room(40);
      const empty = await sheet(at.teacher.cookie, at.sessionId);
      expect(empty.body).toMatchObject({
        savedAt: null,
        lock: { teacherUntil: daysFromNow(1), locked: false, canChange: true, needsReason: false },
      });
      expect(empty.body.students).toHaveLength(40);
      const all = at.enrollments.map((_, i) =>
        i < 3 ? 'absent' : i < 5 ? 'late' : i < 6 ? 'leave' : 'present',
      );
      const [one, two] = await Promise.all([
        save(at.teacher.cookie, at, all),
        save(at.teacher.cookie, at, all),
      ]);
      expect([one.status, two.status]).toEqual([200, 200]);
      expect((await save(at.teacher.cookie, at, all)).body).toEqual(one.body);
      expect(marks(one.body).filter((mark) => mark === 'absent')).toHaveLength(3);
      expect(await sent(at.id, 'student.absent')).toBe(3);
      const [count, row] = await inDatabase(at.id, async (tx) => [
        await tx.attendanceRecord.count({ where: { tenantId: at.id } }),
        await tx.classSession.findFirst({ where: { tenantId: at.id, id: at.sessionId } }),
      ]);
      expect({ count, taughtBy: row!.taughtById }).toEqual({ count: 40, taughtBy: at.teacher.id });
      const audit = (await world.auditRows(at.id)).filter(
        ({ action }) => action === 'class_session.attendance',
      );
      expect(audit).toMatchObject([{ newValue: { present: 34, absent: 3, late: 2, leave: 1 } }]);
    });

    it('can be changed the same day, and an absence is told once', async () => {
      const at = await room();
      await save(at.teacher.cookie, at, ['absent', 'present']);
      await save(at.teacher.cookie, at, ['present', 'absent']);
      const { body } = await save(at.teacher.cookie, at, ['absent', 'absent']);
      expect(marks(body)).toEqual(['absent', 'absent']);
      expect(await sent(at.id, 'student.absent')).toBe(2);
      const actions = (await world.auditRows(at.id)).map(({ action }) => action);
      expect(actions.filter((action) => action === 'attendance.correct')).toHaveLength(3);
    });

    it('tells no parent who did not agree to messages', async () => {
      const at = await room(1, false);
      expect((await save(at.teacher.cookie, at, ['absent'])).status).toBe(200);
      expect(await sent(at.id, 'student.absent')).toBe(0);
    });

    it('needs the whole class, on the day or later', async () => {
      const at = await room();
      const codeOf = async (...input: Parameters<typeof save>) => {
        const { status, body } = await save(...input);
        return [status, body.code];
      };
      const { cookie } = at.teacher;
      expect(await codeOf(cookie, at, ['present'])).toEqual([422, 'WRONG_STUDENTS']);
      const stranger = {
        ...at,
        enrollments: [at.enrollments[0]!, (await room(1)).enrollments[0]!],
      };
      expect(await codeOf(cookie, stranger, ['present', 'present'])).toEqual([
        422,
        'WRONG_STUDENTS',
      ]);
      await moveBack(at, -1);
      expect(await codeOf(cookie, at, ['present', 'present'])).toEqual([422, 'CLASS_NOT_YET']);
      await moveBack(at, 0);
      await patch(`sessions/${at.sessionId}`, { status: 'cancelled', reason: 'Rain' }, at.cookie);
      expect(await codeOf(cookie, at, ['present', 'present'])).toEqual([422, 'CLASS_CANCELLED']);
      expect(await sent(at.id, 'student.absent')).toBe(0);
    });

    it('is saved by the teacher of the class and by the office only', async () => {
      const at = await room();
      const other = await person(at.id, 'teacher');
      const accountant = await person(at.id, 'accountant');
      const south = (await post('branches', { name: 'South' }, at.cookie)).body['id'] as string;
      const elsewhere = await person(at.id, 'admin', [south]);
      const all: AttendanceStatus[] = ['present', 'present'];
      for (const cookie of [other.cookie, elsewhere.cookie, (await owner()).cookie]) {
        expect((await save(cookie, at, all)).status).toBe(404);
        expect((await sheet(cookie, at.sessionId)).status).toBe(404);
      }
      expect((await save(accountant.cookie, at, all)).status).toBe(403);
      expect((await save(at.cookie, at, all)).status).toBe(200);
      const change = { status: 'cancelled', reason: 'Too late for this' };
      expect((await patch(`sessions/${at.sessionId}`, change, at.cookie)).body).toMatchObject({
        code: 'ATTENDANCE_SAVED',
      });
    });
  });
}

export function substituteScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = attendanceClient(world);
  const { room, save, sheet, moveBack, person, owner, patch, post, get, names, readBatch } = client;
  const classes = async (cookie: string, days = 0) =>
    ((await get(`sessions?date=${daysFromNow(days)}`, cookie)).body as ClassList).data;

  describe('a substitute', () => {
    it('opens and marks the assigned class, and no other class of that batch', async () => {
      const at = await room();
      const helper = await person(at.id, 'teacher');
      const path = `sessions/${at.sessionId}`;
      const assign = { substituteId: helper.id };
      expect((await patch(path, assign, at.teacher.cookie)).status).toBe(403);
      expect((await patch(path, assign, helper.cookie)).status).toBe(403);
      expect((await patch(path, assign, at.cookie)).body).toMatchObject({
        teacher: { id: at.teacher.id },
        substitute: { id: helper.id },
        taughtBy: null,
      });
      const [next] = await classes(at.cookie, 7);
      expect((await classes(helper.cookie)).map(({ id }) => id)).toEqual([at.sessionId]);
      expect(await classes(helper.cookie, 7)).toEqual([]);
      expect((await sheet(helper.cookie, next!.id)).status).toBe(404);
      expect((await save(helper.cookie, at, ['present', 'present'], next!.id)).status).toBe(404);
      expect(await names(helper.cookie)).toEqual([]);
      expect(await readBatch(helper.cookie, at.batchId)).toMatchObject({ status: 404 });

      expect((await save(helper.cookie, at, ['present', 'late'])).status).toBe(200);
      // The teacher share is counted by who gave the class.
      expect(await classes(at.cookie)).toMatchObject([{ taughtBy: { id: helper.id } }]);
      expect((await patch(path, { substituteId: null }, at.cookie)).body).toMatchObject({
        code: 'ATTENDANCE_SAVED',
      });
      expect(
        (await world.auditRows(at.id)).filter((row) => row.action === 'class_session.update'),
      ).toMatchObject([
        { oldValue: { substituteId: null }, newValue: { substituteId: helper.id } },
      ]);
    });

    it('loses the class when somebody else gets it', async () => {
      const at = await room();
      const [one, two] = [await person(at.id, 'teacher'), await person(at.id, 'teacher')];
      const path = `sessions/${at.sessionId}`;
      await patch(path, { substituteId: one.id }, at.cookie);
      await patch(path, { substituteId: two.id }, at.cookie);
      expect(await classes(one.cookie)).toEqual([]);
      expect(await classes(two.cookie)).toHaveLength(1);
      expect((await save(one.cookie, at, ['present', 'present'])).status).toBe(404);
    });

    it('must teach in that branch, and the class must take place', async () => {
      const at = await room();
      const south = (await post('branches', { name: 'South' }, at.cookie)).body['id'] as string;
      const [far, accountant] = [
        await person(at.id, 'teacher', [south]),
        await person(at.id, 'accountant'),
      ];
      const stranger = await person((await owner()).id, 'teacher');
      const path = `sessions/${at.sessionId}`;
      const codeFor = async (substituteId: string) =>
        (await patch(path, { substituteId }, at.cookie)).body['code'];
      for (const { id } of [far, accountant, stranger]) {
        expect(await codeFor(id)).toBe('TEACHER_UNKNOWN');
      }
      expect(await codeFor(at.teacher.id)).toBe('SAME_TEACHER');
      await patch(path, { status: 'cancelled', reason: 'Rain' }, at.cookie);
      const helper = await person(at.id, 'teacher');
      expect(await codeFor(helper.id)).toBe('CLASS_CANCELLED');
      await moveBack(at, 0);
    });
  });
}

export function correctionScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = attendanceClient(world);
  const { room, save, moveBack, person, owner, patch, get, sent } = client;
  const detail = async (cookie: string, id: string) => {
    const answer = await get(`attendance/${id}`, cookie);
    return { status: answer.status, body: answer.body as AttendanceDetail };
  };

  describe('a correction', () => {
    it('is free for the teacher until the end of the next day', async () => {
      const at = await room();
      const { body } = await save(at.teacher.cookie, at, ['late', 'present']);
      const id = body.students[0]!.record!.id;
      await moveBack(at, 1);
      const changed = await patch(`attendance/${id}`, { status: 'present' }, at.teacher.cookie);
      expect(changed).toMatchObject({
        status: 200,
        body: {
          status: 'present',
          lock: { teacherUntil: daysFromNow(0), locked: false, canChange: true },
          history: [{ from: 'late', to: 'present', reason: null }],
        },
      });
      // Nothing changes, so nothing is written.
      await patch(`attendance/${id}`, { status: 'present' }, at.teacher.cookie);
      expect((await detail(at.teacher.cookie, id)).body.history).toHaveLength(1);
    });

    it('needs an admin and a reason after that, and the history shows both', async () => {
      const at = await room();
      const { body } = await save(at.teacher.cookie, at, ['present', 'present']);
      const id = body.students[0]!.record!.id;
      await moveBack(at, 2);
      const path = `attendance/${id}`;
      const change = { status: 'absent', reason: 'The gate list says so' };
      const refused = { status: 403, body: { code: 'ATTENDANCE_LOCKED' } };
      expect(await patch(path, change, at.teacher.cookie)).toMatchObject(refused);
      expect(await save(at.teacher.cookie, at, ['absent', 'present'])).toMatchObject(refused);
      const needsReason = { status: 422, body: { code: 'REASON_NEEDED' } };
      expect(await patch(path, { status: 'absent' }, at.cookie)).toMatchObject(needsReason);
      expect(await save(at.cookie, at, ['absent', 'present'])).toMatchObject(needsReason);
      expect((await detail(at.teacher.cookie, id)).body).toMatchObject({
        status: 'present',
        lock: { teacherUntil: daysFromNow(-1), locked: true, canChange: false },
        history: [],
      });

      expect((await patch(path, change, at.cookie)).body).toMatchObject({
        status: 'absent',
        lock: { locked: true, canChange: true, needsReason: true },
        history: [{ from: 'present', to: 'absent', reason: 'The gate list says so' }],
      });
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({
        action: 'attendance.correct',
        oldValue: { status: 'present' },
        newValue: { status: 'absent' },
        reason: 'The gate list says so',
      });
      // It is too late to tell a parent about it.
      expect(await sent(at.id, 'student.absent')).toBe(0);
    });

    it('of a forgotten list needs an admin too', async () => {
      const at = await room();
      await moveBack(at, 3);
      const all: AttendanceStatus[] = ['present', 'absent'];
      expect((await save(at.teacher.cookie, at, all)).body.code).toBe('ATTENDANCE_LOCKED');
      expect((await save(at.cookie, at, all)).status).toBe(200);
      expect(await sent(at.id, 'student.absent')).toBe(0);
    });

    it('is closed to other people', async () => {
      const at = await room();
      const { body } = await save(at.teacher.cookie, at, ['present', 'present']);
      const path = `attendance/${body.students[0]!.record!.id}`;
      const outside = [
        await person(at.id, 'teacher'),
        await person(at.id, 'admin', []),
        await owner(),
      ];
      for (const { cookie } of outside) {
        expect((await patch(path, { status: 'absent' }, cookie)).status).toBe(404);
        expect((await get(path, cookie)).status).toBe(404);
      }
    });
  });
}

export function correctionMessageScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { room, save, person, patch, post, sent } = attendanceClient(world);
  const CORRECTED = 'student.absent_corrected';

  describe('a wrong absence alert', () => {
    it('is corrected once, and only when somebody chooses it', async () => {
      const at = await room();
      const first = (await save(at.teacher.cookie, at, ['absent', 'present'])).body;
      expect(first.students.map(({ record }) => record!.offerCorrection)).toEqual([false, false]);
      const { id } = first.students[0]!.record!;
      const path = `attendance/${id}/correction-message`;
      expect((await post(path, {}, at.cookie)).body).toMatchObject({ code: 'NOTHING_TO_CORRECT' });

      const changed = await patch(`attendance/${id}`, { status: 'present' }, at.teacher.cookie);
      expect(changed.body).toMatchObject({ offerCorrection: true });
      expect(await sent(at.id, CORRECTED)).toBe(0);
      const other = await person(at.id, 'teacher');
      expect((await post(path, {}, other.cookie)).status).toBe(404);

      const both = await Promise.all([
        post(path, {}, at.teacher.cookie),
        post(path, {}, at.cookie),
      ]);
      expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(both.find(({ status }) => status === 200)!.body).toMatchObject({
        offerCorrection: false,
      });
      expect(await sent(at.id, CORRECTED)).toBe(1);
    });

    it('is told again when the child was absent after all', async () => {
      const at = await room(1);
      const { body } = await save(at.teacher.cookie, at, ['absent']);
      const { id } = body.students[0]!.record!;
      const again = await save(at.teacher.cookie, at, ['late']);
      expect(again.body.students[0]!.record!.offerCorrection).toBe(true);
      await post(`attendance/${id}/correction-message`, {}, at.teacher.cookie);
      await save(at.teacher.cookie, at, ['absent']);
      expect(await sent(at.id, 'student.absent')).toBe(2);
    });

    it('is not offered when no alert was sent', async () => {
      const at = await room(1, false);
      await save(at.teacher.cookie, at, ['absent']);
      const { body } = await save(at.teacher.cookie, at, ['present']);
      expect(body.students[0]!.record!.offerCorrection).toBe(false);
    });
  });
}

export function leaveRequestScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = attendanceClient(world);
  const { room, parentOf, askLeave, leaves, person, owner, sent, names, get } = client;

  describe('a leave request', () => {
    it('goes from a parent to the teacher of the child', async () => {
      const at = await room();
      const parent = await parentOf(at.id, at.children[0]!);
      const { status, body } = await askLeave(parent.cookie, at.children[0]!, 1, 3);
      expect({ status, body }).toMatchObject({
        status: 201,
        body: {
          student: { id: at.children[0], name: 'Aa Child' },
          fromDate: daysFromNow(1),
          toDate: daysFromNow(3),
          reason: 'A wedding',
          status: 'pending',
          decision: null,
        },
      });
      expect(await sent(at.id, 'leave.requested')).toBe(1);
      const other = await person(at.id, 'teacher');
      for (const { cookie } of [parent, at.teacher, at]) {
        expect(await leaves(cookie)).toEqual([body]);
      }
      expect(await leaves(at.cookie, '?status=approved')).toEqual([]);
      expect(await leaves(at.cookie, `?student_id=${at.children[1]}`)).toEqual([]);
      for (const { cookie } of [other, await owner()]) expect(await leaves(cookie)).toEqual([]);
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({
        action: 'leave_request.create',
      });
    });

    it('is only for an own child, and not for days that have passed', async () => {
      const at = await room();
      const parent = await parentOf(at.id, at.children[0]!);
      expect(await names(parent.cookie)).toEqual(['Aa Child']);
      expect((await askLeave(parent.cookie, at.children[1]!)).status).toBe(404);
      expect((await askLeave(parent.cookie, at.children[0]!, -1)).body.code).toBe('LEAVE_IN_PAST');
      expect((await askLeave(at.teacher.cookie, at.children[0]!)).status).toBe(403);
      expect((await askLeave((await owner()).cookie, at.children[0]!)).status).toBe(404);
      // The office enters it for a parent who called.
      expect((await askLeave(at.cookie, at.children[0]!, -1)).status).toBe(201);
      // The class list has other children, so it is closed to a parent.
      expect((await get(`batches/${at.batchId}/enrollments`, parent.cookie)).status).toBe(404);
      expect((await get(`sessions/${at.sessionId}/attendance`, parent.cookie)).status).toBe(403);
    });

    it('never overlaps another one, also at the same moment', async () => {
      const at = await room();
      const parent = await parentOf(at.id, at.children[0]!);
      const both = await Promise.all([
        askLeave(parent.cookie, at.children[0]!, 1, 3),
        askLeave(parent.cookie, at.children[0]!, 3, 5),
      ]);
      expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(both.find(({ status }) => status === 409)!.body.code).toBe('LEAVE_OVERLAPS');
      expect((await askLeave(parent.cookie, at.children[0]!, 6)).status).toBe(201);
      expect((await askLeave(at.cookie, at.children[1]!, 1, 3)).status).toBe(201);
    });
  });
}

export function leaveDecisionScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = attendanceClient(world);
  const { room, parentOf, askLeave, leaves, person, owner, sent, save, sheet, marks } = client;
  const { moveBack, post, patch } = client;
  const decide = async (cookie: string, id: string, what: 'approve' | 'reject', note?: string) => {
    const { status, body } = await post(`leave-requests/${id}/${what}`, { note }, cookie);
    return { status, body: body as unknown as Leave & { code?: string } };
  };

  describe('a decision about leave', () => {
    it('that is a yes makes "leave" of "absent", without an alert', async () => {
      const at = await room();
      const parent = await parentOf(at.id, at.children[0]!);
      const { id } = (await askLeave(parent.cookie, at.children[0]!)).body;
      const { body } = await decide(at.teacher.cookie, id, 'approve', 'Have fun');
      expect(body).toMatchObject({ status: 'approved', decision: { note: 'Have fun' } });
      expect(await leaves(parent.cookie)).toEqual([body]);

      const before = (await sheet(at.teacher.cookie, at.sessionId)).body;
      expect(before.students.map(({ onLeave }) => onLeave)).toEqual([true, false]);
      const saved = (await save(at.teacher.cookie, at, ['absent', 'absent'])).body;
      expect(marks(saved)).toEqual(['leave', 'absent']);
      expect(await sent(at.id, 'student.absent')).toBe(1);
      expect((await save(at.teacher.cookie, at, ['absent', 'absent'])).body).toEqual(saved);

      // The child came after all, and one correction later was away.
      const record = saved.students[0]!.record!.id;
      const change = async (status: AttendanceStatus) =>
        (await patch(`attendance/${record}`, { status }, at.teacher.cookie)).body['status'];
      expect(await change('present')).toBe('present');
      expect(await change('absent')).toBe('leave');
      expect(await sent(at.id, 'student.absent')).toBe(1);
    });

    it('that comes after the class changes "absent" only', async () => {
      const at = await room();
      await save(at.teacher.cookie, at, ['absent', 'present']);
      for (const child of at.children) {
        const { id } = (await askLeave(at.cookie, child)).body;
        expect((await decide(at.teacher.cookie, id, 'approve')).status).toBe(200);
      }
      expect(marks((await sheet(at.cookie, at.sessionId)).body)).toEqual(['leave', 'present']);
      const corrected = (await world.auditRows(at.id)).filter(
        ({ action }) => action === 'attendance.correct',
      );
      expect(corrected).toMatchObject([
        {
          oldValue: { status: 'absent' },
          newValue: { status: 'leave' },
          reason: 'Approved leave: A wedding',
        },
      ]);
    });

    it('that is a no changes nothing, and the days can be asked for again', async () => {
      const at = await room();
      const parent = await parentOf(at.id, at.children[0]!);
      const { id } = (await askLeave(parent.cookie, at.children[0]!)).body;
      expect((await decide(at.teacher.cookie, id, 'reject')).status).toBe(400);
      const { body } = await decide(at.teacher.cookie, id, 'reject', 'There is a test');
      expect(body).toMatchObject({ status: 'rejected', decision: { note: 'There is a test' } });
      expect(marks((await save(at.teacher.cookie, at, ['absent', 'present'])).body)).toEqual([
        'absent',
        'present',
      ]);
      expect(await sent(at.id, 'student.absent')).toBe(1);
      expect((await askLeave(parent.cookie, at.children[0]!)).status).toBe(201);
    });

    it('is told to the main guardian, a yes and a no, only with consent', async () => {
      const at = await room();
      for (const [index, what] of (['approve', 'reject'] as const).entries()) {
        const { id } = (await askLeave(at.cookie, at.children[index]!)).body;
        expect((await decide(at.teacher.cookie, id, what, 'A note')).status).toBe(200);
        expect(await sent(at.id, 'leave.decided')).toBe(index + 1);
        // A second decision is refused, so it tells nobody.
        await decide(at.cookie, id, 'approve');
        expect(await sent(at.id, 'leave.decided')).toBe(index + 1);
      }
      const silent = await room(1, false);
      const { id } = (await askLeave(silent.cookie, silent.children[0]!)).body;
      expect((await decide(silent.cookie, id, 'approve')).status).toBe(200);
      expect(await sent(silent.id, 'leave.decided')).toBe(0);
    });

    it('is made once, by the teacher of the child or the office', async () => {
      const at = await room();
      const parent = await parentOf(at.id, at.children[0]!);
      const { id } = (await askLeave(parent.cookie, at.children[0]!)).body;
      expect((await decide(parent.cookie, id, 'approve')).status).toBe(403);
      const outside = [
        await person(at.id, 'teacher'),
        await person(at.id, 'admin', []),
        await owner(),
      ];
      for (const { cookie } of outside) {
        expect((await decide(cookie, id, 'approve')).status).toBe(404);
      }
      const both = await Promise.all([
        decide(at.cookie, id, 'approve'),
        decide(at.teacher.cookie, id, 'reject', 'No'.repeat(2)),
      ]);
      expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(both.find(({ status }) => status === 409)!.body.code).toBe('LEAVE_DECIDED');
    });

    it('about a locked list needs an admin', async () => {
      const at = await room();
      await save(at.teacher.cookie, at, ['absent', 'present']);
      await moveBack(at, 3);
      const { id } = (await askLeave(at.cookie, at.children[0]!, -3)).body;
      const refused = await decide(at.teacher.cookie, id, 'approve');
      expect(refused).toMatchObject({ status: 403, body: { code: 'ATTENDANCE_LOCKED' } });
      expect(await leaves(at.cookie, '?status=pending')).toHaveLength(1);
      expect((await decide(at.cookie, id, 'approve')).status).toBe(200);
      expect(marks((await sheet(at.cookie, at.sessionId)).body)).toEqual(['leave', 'present']);
    });
  });
}
