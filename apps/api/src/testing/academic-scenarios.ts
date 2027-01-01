import { today } from '@ims/contracts';
import type {
  Batch,
  BatchList,
  ClassList,
  Course,
  CourseList,
  Enrollment,
  EnrollmentList,
  Subject,
  SubjectList,
} from '@ims/contracts';
import { lockInstitute, planClasses } from '@ims/db';
import { beforeEach, describe, expect, it } from 'vitest';
import type { InstituteWorld } from './institute-scenarios.js';
import { studentClient } from './student-scenarios.js';

/** A day in Pakistan before or after today. */
export const daysFromNow = (days: number) => today(new Date(Date.now() + days * 86_400_000));

/** Calls the API as people who organise the teaching. */
export function academicClient(world: InstituteWorld) {
  const client = studentClient(world);
  const { post, get } = client;
  const typed =
    (send: typeof client.patch) => async (path: string, input: object, cookie: string) => {
      const answer = await send(path, input, cookie);
      return { status: answer.status, body: answer.body as Record<string, unknown> };
    };
  const [patch, put] = [typed(client.patch), typed(client.put)];
  const addSubject = async (cookie: string, name: string) =>
    (await post('subjects', { name }, cookie)).body as unknown as Subject;
  const addCourse = async (cookie: string, name: string, subjectIds: string[] = []) =>
    (await post('courses', { name, subjectIds }, cookie)).body as unknown as Course;
  const courses = async (cookie: string, query = '') =>
    ((await get(`courses${query}`, cookie)).body as CourseList).data;
  const subjects = async (cookie: string, query = '') =>
    ((await get(`subjects${query}`, cookie)).body as SubjectList).data;
  let session = 0;
  /** An owner with a course and a session that is running now. */
  const school = async () => {
    const boss = await client.owner();
    const course = await addCourse(boss.cookie, 'Physics');
    session += 1;
    const { body } = await post(
      'academic-sessions',
      { name: `Session ${session}`, startDate: daysFromNow(-60), endDate: daysFromNow(200) },
      boss.cookie,
    );
    return { ...boss, courseId: course.id, academicSessionId: body['id'] as string };
  };
  type School = Awaited<ReturnType<typeof school>>;
  const newBatch = ({ courseId, academicSessionId, branchId }: School, more: object = {}) => ({
    courseId,
    academicSessionId,
    branchId,
    name: 'Morning',
    capacity: 30,
    ...more,
  });
  const addBatch = async (at: School, more: object = {}, cookie = at.cookie) => {
    const { status, body } = await post('batches', newBatch(at, more), cookie);
    return { status, body: body as unknown as Batch & { code?: string } };
  };
  const readBatch = async (cookie: string, id: string) =>
    (await get(`batches/${id}`, cookie)).body as Batch;
  const batchNames = async (cookie: string, query = '') =>
    ((await get(`batches${query}`, cookie)).body as BatchList).data.map(({ name }) => name);
  const mine = { addSubject, addCourse, courses, subjects, school, newBatch, addBatch, readBatch };
  return { ...client, post, patch, put, get, ...mine, batchNames };
}

export function courseScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { addSubject, addCourse, courses, subjects, owner, person, post, patch } =
    academicClient(world);

  describe('courses and subjects', () => {
    it('are linked, changed and kept when they become inactive', async () => {
      const { id, cookie } = await owner();
      const physics = await addSubject(cookie, 'Physics');
      const maths = await addSubject(cookie, 'Maths');
      const course = await addCourse(cookie, 'Class 9', [physics.id]);
      expect(course).toMatchObject({ name: 'Class 9', status: 'active', subjects: [physics] });

      const change = { name: 'Class 9 Science', subjectIds: [maths.id] };
      const { body } = await patch(`courses/${course.id}`, change, cookie);
      expect(body).toMatchObject({ name: 'Class 9 Science', subjects: [maths] });
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'course.update',
        recordType: 'course',
        oldValue: { name: 'Class 9', subjects: [{ name: 'Physics' }] },
        newValue: { name: 'Class 9 Science', subjects: [{ name: 'Maths' }] },
      });

      await patch(`courses/${course.id}`, { status: 'inactive' }, cookie);
      await patch(`subjects/${maths.id}`, { status: 'inactive' }, cookie);
      expect(await courses(cookie, '?status=active')).toEqual([]);
      expect(await courses(cookie)).toMatchObject([
        { status: 'inactive', subjects: [{ name: 'Maths', status: 'inactive' }] },
      ]);
      expect(await subjects(cookie, '?status=active')).toEqual([physics]);
      expect(await subjects(cookie)).toHaveLength(2);
    });

    it('have one name each, and only known subjects', async () => {
      const [boss, other] = [await owner(), await owner()];
      await addSubject(boss.cookie, 'Physics');
      const course = await addCourse(boss.cookie, 'Class 9');
      expect((await post('subjects', { name: 'PHYSICS' }, boss.cookie)).body).toMatchObject({
        code: 'NAME_TAKEN',
      });
      expect((await post('courses', { name: 'class 9' }, boss.cookie)).status).toBe(409);
      const theirs = await addSubject(other.cookie, 'Physics');
      expect(theirs.name).toBe('Physics');
      for (const [method, path] of [
        [post, 'courses'],
        [patch, `courses/${course.id}`],
      ] as const) {
        const answer = await method(path, { name: 'New', subjectIds: [theirs.id] }, boss.cookie);
        expect(answer).toMatchObject({ status: 422, body: { code: 'SUBJECT_UNKNOWN' } });
      }
      expect(await courses(boss.cookie)).toMatchObject([{ name: 'Class 9' }]);
      expect((await patch(`courses/${course.id}`, { name: 'X' }, other.cookie)).status).toBe(404);
      expect((await patch(`subjects/${theirs.id}`, { name: 'X' }, boss.cookie)).status).toBe(404);
    });

    it('are seen by teachers and changed by people of the whole institute', async () => {
      const boss = await owner();
      const course = await addCourse(boss.cookie, 'Class 9');
      const teacher = await person(boss.id, 'teacher');
      const admin = await person(boss.id, 'admin', [boss.branchId]);
      expect(await courses(teacher.cookie)).toEqual([course]);
      for (const { cookie } of [teacher, admin]) {
        expect((await post('courses', { name: 'Mine' }, cookie)).status).toBe(403);
        expect((await post('subjects', { name: 'Mine' }, cookie)).status).toBe(403);
        expect((await patch(`courses/${course.id}`, { name: 'Mine' }, cookie)).status).toBe(403);
      }
    });
  });
}

export function batchScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = academicClient(world);
  const { school, addBatch, readBatch, batchNames, person, owner, add, enrol, post, patch } =
    client;
  const monday = { weekday: 1, startsAt: '09:00', endsAt: '10:00' };

  describe('batches', () => {
    it('show their teacher, timing and places, in one branch and session', async () => {
      const at = await school();
      const teacher = await person(at.id, 'teacher', [at.branchId]);
      const later = { weekday: 3, startsAt: '08:00', endsAt: '09:00' };
      const more = { teacherId: teacher.id, room: 'Lab 1', times: [later, monday] };
      const { status, body } = await addBatch(at, more);
      expect({ status, body }).toMatchObject({
        status: 201,
        body: {
          name: 'Morning',
          kind: 'batch',
          status: 'active',
          branchId: at.branchId,
          course: { name: 'Physics' },
          academicSession: { id: at.academicSessionId },
          teacher: { id: teacher.id },
          room: 'Lab 1',
          places: { used: 0, free: 30 },
          times: [monday, later],
          warnings: [],
        },
      });
      expect(await readBatch(at.cookie, body.id)).toEqual(body);
      const change = { times: [later], teacherId: null, status: 'inactive' };
      expect((await patch(`batches/${body.id}`, change, at.cookie)).body).toEqual({
        ...body,
        ...change,
        teacher: null,
        teacherId: undefined,
      });
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({
        action: 'batch.update',
        oldValue: { status: 'active', times: [monday, later] },
        newValue: { status: 'inactive', teacher: null },
      });
      expect(await batchNames(at.cookie, '?status=active')).toEqual([]);
      expect(await batchNames(at.cookie, `?course_id=${at.courseId}`)).toEqual(['Morning']);
      expect((await addBatch(at, { name: 'MORNING' })).body.code).toBe('NAME_TAKEN');
    });

    it('ask about a combined lecture when the teacher has another batch then', async () => {
      const at = await school();
      const teacherId = (await person(at.id, 'teacher')).id;
      const first = (await addBatch(at, { name: 'One', teacherId, times: [monday] })).body;
      const free = { weekday: 1, startsAt: '10:00', endsAt: '11:00' };
      const next = await addBatch(at, { name: 'Two', teacherId, times: [free], combined: true });
      // Nothing is combined when there is no other batch.
      expect(next).toMatchObject({ status: 201, body: { warnings: [] } });
      const clash = { weekday: 1, startsAt: '09:30', endsAt: '10:30' };
      const three = { name: 'Three', teacherId, times: [clash] };
      for (const more of [three, { ...three, combined: false }]) {
        const { status, body } = await addBatch(at, more);
        expect({ status, body }).toMatchObject({ status: 409, body: { code: 'TEACHER_BUSY' } });
        expect(JSON.stringify(body)).toMatch(/One.*Two|Two.*One/);
      }
      expect((await batchNames(at.cookie)).sort()).toEqual(['One', 'Two']);

      const { status, body } = await addBatch(at, { ...three, combined: true });
      expect({ status, warnings: body.warnings }).toEqual({
        status: 201,
        warnings: [
          { name: 'One', id: first.id },
          { name: 'Two', id: next.body.id },
        ]
          .map((batch) => ({ code: 'TEACHER_BUSY', batch, time: clash, combined: true }))
          .sort((a, b) => a.batch.id.localeCompare(b.batch.id)),
      });
      const audit = (await world.auditRows(at.id)).at(-1)!.newValue as { combinedWith: string[] };
      expect(audit.combinedWith.sort()).toEqual(['One', 'Two']);
      // The other batch says so too.
      expect((await readBatch(at.cookie, first.id)).warnings).toMatchObject([{ combined: true }]);
      await patch(`batches/${body.id}`, { status: 'inactive' }, at.cookie);
      expect((await readBatch(at.cookie, first.id)).warnings).toEqual([]);
    });

    it('ask again only when the teacher, the times or the status change', async () => {
      const at = await school();
      const [one, two] = [await person(at.id, 'teacher'), await person(at.id, 'teacher')];
      await addBatch(at, { name: 'One', teacherId: one.id, times: [monday] });
      const { id } = (await addBatch(at, { name: 'Two', teacherId: two.id, times: [monday] })).body;
      const change = async (input: object) => {
        const answer = await patch(`batches/${id}`, input, at.cookie);
        return { status: answer.status, warnings: (answer.body as unknown as Batch).warnings };
      };
      expect((await change({ teacherId: one.id })).status).toBe(409);
      expect((await readBatch(at.cookie, id)).teacher!.id).toBe(two.id);
      expect(await change({ teacherId: one.id, combined: true })).toMatchObject({
        status: 200,
        warnings: [{ combined: true }],
      });
      // The form sends everything again, with another room.
      const same = { teacherId: one.id, times: [monday], room: 'Hall' };
      expect(await change(same)).toMatchObject({ status: 200, warnings: [{ combined: true }] });
      const longer = { weekday: 1, startsAt: '09:00', endsAt: '10:30' };
      expect((await change({ times: [longer] })).status).toBe(409);
      expect((await change({ status: 'inactive' })).status).toBe(200);
      expect((await change({ status: 'active' })).status).toBe(409);
    });

    it('take only a course, session, branch and teacher that fit', async () => {
      const at = await school();
      const south = (await post('branches', { name: 'South' }, at.cookie)).body['id'] as string;
      const other = await school();
      const old = await post(
        'academic-sessions',
        { name: 'Old', startDate: '2020-01-01', endDate: '2020-12-31' },
        at.cookie,
      );
      const elsewhere = await person(at.id, 'teacher', [south]);
      const accountant = await person(at.id, 'accountant');
      const cases: [object, number, string][] = [
        [{ courseId: other.courseId }, 422, 'COURSE_UNKNOWN'],
        [{ academicSessionId: other.academicSessionId }, 422, 'SESSION_UNKNOWN'],
        [{ academicSessionId: old.body['id'] }, 422, 'SESSION_UNKNOWN'],
        [{ teacherId: elsewhere.id }, 422, 'TEACHER_UNKNOWN'],
        [{ teacherId: accountant.id }, 422, 'TEACHER_UNKNOWN'],
        [{ capacity: 0 }, 400, 'INVALID_INPUT'],
      ];
      for (const [more, status, code] of cases) {
        expect([more, await addBatch(at, more)]).toMatchObject([more, { status, body: { code } }]);
      }
      await patch(`courses/${at.courseId}`, { status: 'inactive' }, at.cookie);
      expect((await addBatch(at)).body.code).toBe('COURSE_UNKNOWN');
      expect(await batchNames(at.cookie)).toEqual([]);
    });

    it('are seen by their teacher only, and stay in the branch', async () => {
      const at = await school();
      const south = (await post('branches', { name: 'South' }, at.cookie)).body['id'] as string;
      const teacher = await person(at.id, 'teacher');
      const own = (await addBatch(at, { name: 'Own', teacherId: teacher.id })).body;
      const hidden = (await addBatch(at, { name: 'Hidden', branchId: south })).body;
      const admin = await person(at.id, 'admin', [at.branchId]);
      expect(await batchNames(teacher.cookie)).toEqual(['Own']);
      expect(await batchNames(admin.cookie)).toEqual(['Own']);
      expect((await patch(`batches/${own.id}`, { room: 'A' }, teacher.cookie)).status).toBe(403);
      const outsiders = [teacher.cookie, admin.cookie, (await owner()).cookie];
      for (const cookie of outsiders) {
        expect(await readBatch(cookie, hidden.id)).toMatchObject({ status: 404 });
      }
      expect((await patch(`batches/${hidden.id}`, { room: 'A' }, admin.cookie)).status).toBe(404);
      expect((await addBatch(at, { branchId: south, name: 'X' }, admin.cookie)).status).toBe(404);
    });

    it('cannot get fewer places than students', async () => {
      const at = await school();
      const { id } = (await addBatch(at)).body;
      for (const name of ['One Child', 'Two Child']) {
        await enrol(at.id, (await add(at.cookie, at.branchId, name)).body.id, id);
      }
      const answer = await patch(`batches/${id}`, { capacity: 1 }, at.cookie);
      expect(answer).toMatchObject({ status: 422, body: { code: 'CAPACITY_TOO_SMALL' } });
      await patch(`batches/${id}`, { capacity: 2 }, at.cookie);
      expect(await readBatch(at.cookie, id)).toMatchObject({
        capacity: 2,
        places: { used: 2, free: 0 },
      });
    });
  });
}

export function enrollmentScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = academicClient(world);
  const { school, addBatch, readBatch, person, owner, add, profile, names, post, patch, get } =
    client;
  const enroll = async (cookie: string, batchId: string, studentId: string, more: object = {}) => {
    const path = `batches/${batchId}/enrollments`;
    const { status, body } = await post(path, { studentId, ...more }, cookie);
    return { status, body: body as unknown as Enrollment & { code?: string } };
  };
  const inBatch = async (cookie: string, batchId: string, query = '') =>
    ((await get(`batches/${batchId}/enrollments${query}`, cookie)).body as EnrollmentList).data;

  describe('enrolments', () => {
    it('move with a date and a reason, and the old one stays', async () => {
      const at = await school();
      const [morning, evening] = [
        (await addBatch(at)).body,
        (await addBatch(at, { name: 'Evening' })).body,
      ];
      const child = (await add(at.cookie, at.branchId, 'One Child')).body;
      const joined = await enroll(at.cookie, morning.id, child.id, { startedOn: daysFromNow(-30) });
      expect(joined).toMatchObject({
        status: 201,
        body: { student: { name: 'One Child' }, status: 'active', startedOn: daysFromNow(-30) },
      });
      expect((await enroll(at.cookie, morning.id, child.id)).body.code).toBe('ALREADY_ENROLLED');

      const move = { batchId: evening.id, date: daysFromNow(-1), reason: 'Another time' };
      const path = `enrollments/${joined.body.id}/transfer`;
      const moved = await post(path, move, at.cookie);
      expect(moved).toMatchObject({
        status: 201,
        body: { batchId: evening.id, status: 'active', startedOn: daysFromNow(-1) },
      });
      expect((await post(path, move, at.cookie)).body).toMatchObject({ code: 'ENROLLMENT_ENDED' });

      expect((await profile(at.cookie, child.id)).enrollments).toMatchObject([
        {
          id: joined.body.id,
          batchName: 'Morning',
          status: 'transferred',
          startedOn: daysFromNow(-30),
          endedOn: daysFromNow(-1),
          reason: 'Another time',
        },
        { batchName: 'Evening', status: 'active', endedOn: null },
      ]);
      expect(await inBatch(at.cookie, morning.id)).toEqual([]);
      expect(await inBatch(at.cookie, morning.id, '?status=all')).toHaveLength(1);
      expect(await inBatch(at.cookie, evening.id)).toHaveLength(1);
      expect((await readBatch(at.cookie, morning.id)).places.used).toBe(0);
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({
        action: 'enrollment.transfer',
        oldValue: { batchId: morning.id },
        newValue: { batchId: evening.id, reason: 'Another time' },
      });
    });

    it('never fill a batch above its capacity, also at the same moment', async () => {
      const at = await school();
      const small = (await addBatch(at, { capacity: 2 })).body;
      const wide = (await addBatch(at, { name: 'Wide' })).body;
      const children: string[] = [];
      for (const name of ['One Child', 'Two Child', 'Three Child', 'Four Child']) {
        children.push((await add(at.cookie, at.branchId, name)).body.id);
      }
      const waiting = await enroll(at.cookie, wide.id, children[3]!);
      const answers = await Promise.all([
        ...children.slice(0, 3).map((id) => enroll(at.cookie, small.id, id)),
        post(
          `enrollments/${waiting.body.id}/transfer`,
          { batchId: small.id, reason: 'Moves' },
          at.cookie,
        ),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual([201, 201, 422, 422]);
      expect(answers.find(({ status }) => status === 422)!.body).toMatchObject({
        code: 'BATCH_FULL',
      });
      expect((await readBatch(at.cookie, small.id)).places).toEqual({ used: 2, free: 0 });
      // Whoever did not get a place is still where they were.
      const all = await inBatch(at.cookie, wide.id, '?status=all');
      const moved = answers[3]!.status === 201;
      expect(all.map(({ status }) => status)).toEqual([moved ? 'transferred' : 'active']);
    });

    it('end when a student leaves the batch or the institute', async () => {
      const at = await school();
      const batch = (await addBatch(at)).body;
      const child = (await add(at.cookie, at.branchId, 'One Child')).body;
      const first = (await enroll(at.cookie, batch.id, child.id)).body;
      const leave = (date?: string) =>
        post(`enrollments/${first.id}/leave`, { date, reason: 'Moved away' }, at.cookie);
      expect((await leave(daysFromNow(2))).body).toMatchObject({ code: 'WRONG_DAY' });
      expect((await leave()).body).toMatchObject({ status: 'left', endedOn: daysFromNow(0) });

      expect((await enroll(at.cookie, batch.id, child.id)).status).toBe(201);
      await patch(`students/${child.id}`, { status: 'left' }, at.cookie);
      const all = await inBatch(at.cookie, batch.id, '?status=all');
      expect(all.map(({ status }) => status)).toEqual(['left', 'left']);
      expect((await enroll(at.cookie, batch.id, child.id)).body.code).toBe('STUDENT_LEFT');
    });

    it('keep the student and the batch in one branch', async () => {
      const at = await school();
      const south = (await post('branches', { name: 'South' }, at.cookie)).body['id'] as string;
      const [north, there] = [
        (await addBatch(at)).body,
        (await addBatch(at, { name: 'There', branchId: south })).body,
      ];
      const child = (await add(at.cookie, at.branchId, 'One Child')).body;
      expect((await enroll(at.cookie, there.id, child.id)).body.code).toBe('OTHER_BRANCH');
      const { id } = (await enroll(at.cookie, north.id, child.id)).body;
      const change = await patch(`students/${child.id}`, { branchId: south }, at.cookie);
      expect(change.body).toMatchObject({ code: 'STILL_ENROLLED' });
      const move = { batchId: there.id, reason: 'New home' };
      expect((await post(`enrollments/${id}/transfer`, move, at.cookie)).status).toBe(201);
      expect(await profile(at.cookie, child.id)).toMatchObject({ branchId: south });
    });

    it('are refused for closed batches, wrong days and other people', async () => {
      const at = await school();
      const batch = (await addBatch(at)).body;
      const child = (await add(at.cookie, at.branchId, 'One Child')).body;
      for (const startedOn of [daysFromNow(-61), daysFromNow(201)]) {
        const answer = await enroll(at.cookie, batch.id, child.id, { startedOn });
        expect(answer.body.code).toBe('WRONG_DAY');
      }
      const teacher = await person(at.id, 'teacher');
      await patch(`batches/${batch.id}`, { teacherId: teacher.id }, at.cookie);
      expect((await enroll(teacher.cookie, batch.id, child.id)).status).toBe(403);
      expect(await names(teacher.cookie)).toEqual([]);
      const joined = (await enroll(at.cookie, batch.id, child.id)).body;
      expect(await names(teacher.cookie)).toEqual(['One Child']);
      expect(await inBatch(teacher.cookie, batch.id)).toMatchObject([{ id: joined.id }]);

      const outside = [(await owner()).cookie, (await person(at.id, 'admin', [])).cookie];
      for (const cookie of outside) {
        expect((await enroll(cookie, batch.id, child.id)).status).toBe(404);
        const body = { batchId: batch.id, reason: 'Moves' };
        expect((await post(`enrollments/${joined.id}/transfer`, body, cookie)).status).toBe(404);
        expect((await get(`batches/${batch.id}/enrollments`, cookie)).status).toBe(404);
      }
      await patch(`batches/${batch.id}`, { status: 'inactive' }, at.cookie);
      const next = (await add(at.cookie, at.branchId, 'Two Child')).body;
      expect((await enroll(at.cookie, batch.id, next.id)).body.code).toBe('BATCH_CLOSED');
    });
  });
}

/** 1 is Monday and 7 is Sunday. */
export const weekdayOf = (day: string) => new Date(day).getUTCDay() || 7;

export function classScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = academicClient(world);
  const { school, addBatch, person, owner, post, patch, get, inDatabase } = client;
  const classes = async (cookie: string, query = '') =>
    ((await get(`sessions${query}`, cookie)).body as ClassList).data;
  const at9 = { weekday: weekdayOf(daysFromNow(0)), startsAt: '09:00', endsAt: '10:00' };
  const at11 = { ...at9, startsAt: '11:00', endsAt: '12:00' };
  const plan = (tenantId: string) =>
    inDatabase(tenantId, async (tx) => {
      await lockInstitute(tx, tenantId);
      return planClasses(tx, tenantId, daysFromNow(0));
    });

  describe('the classes of today', () => {
    it('are made once from the times of the batch, for each teacher', async () => {
      const at = await school();
      const [one, two] = [await person(at.id, 'teacher'), await person(at.id, 'teacher')];
      await addBatch(at, { teacherId: one.id, times: [at11, at9], room: 'Lab' });
      await addBatch(at, { name: 'Other', teacherId: two.id, times: [at9] });
      expect(await plan(at.id)).toBe(0);

      const mine = await classes(one.cookie);
      expect(mine).toMatchObject([
        {
          batch: { name: 'Morning' },
          course: { name: 'Physics' },
          room: 'Lab',
          teacher: { id: one.id },
          date: daysFromNow(0),
          startsAt: '09:00',
          status: 'scheduled',
        },
        { startsAt: '11:00' },
      ]);
      expect((await classes(two.cookie)).map(({ batch }) => batch.name)).toEqual(['Other']);
      expect(await classes(at.cookie)).toHaveLength(3);
      expect(await classes(at.cookie, `?date=${daysFromNow(7)}`)).toHaveLength(3);
      expect(await classes(at.cookie, `?date=${daysFromNow(1)}`)).toEqual([]);
      expect(await classes(at.cookie, `?batch_id=${mine[0]!.batch.id}`)).toHaveLength(2);
      expect(await classes((await owner()).cookie)).toEqual([]);
    });

    it('can be cancelled with a reason, which a new plan respects', async () => {
      const at = await school();
      const teacher = await person(at.id, 'teacher');
      await addBatch(at, { teacherId: teacher.id, times: [at9] });
      const [one] = await classes(at.cookie);
      const path = `sessions/${one!.id}`;
      const cancel = { status: 'cancelled', reason: 'Rain in the city' };
      expect((await patch(path, cancel, teacher.cookie)).status).toBe(403);
      expect((await patch(path, cancel, (await owner()).cookie)).status).toBe(404);
      expect((await patch(path, { status: 'cancelled' }, at.cookie)).status).toBe(400);
      expect((await patch(path, cancel, at.cookie)).body).toEqual({
        ...one,
        status: 'cancelled',
        cancelReason: 'Rain in the city',
      });
      expect(await plan(at.id)).toBe(0);
      expect(await classes(teacher.cookie)).toMatchObject([{ status: 'cancelled' }]);
      const back = await patch(path, { status: 'scheduled' }, at.cookie);
      expect(back.body).toEqual(one);
      expect((await world.auditRows(at.id)).at(-1)).toMatchObject({
        action: 'class_session.update',
        oldValue: { status: 'cancelled', reason: 'Rain in the city' },
        newValue: { status: 'scheduled' },
      });
    });

    it('follow a change of the times from tomorrow, and of the teacher at once', async () => {
      const at = await school();
      const south = (await post('branches', { name: 'South' }, at.cookie)).body['id'] as string;
      const [one, two] = [await person(at.id, 'teacher'), await person(at.id, 'teacher')];
      const { id } = (await addBatch(at, { teacherId: one.id, times: [at9] })).body;
      await patch(`batches/${id}`, { times: [at11], teacherId: two.id }, at.cookie);
      const starts = async (cookie: string, days: number) =>
        (await classes(cookie, `?date=${daysFromNow(days)}`)).map(({ startsAt }) => startsAt);
      expect(await starts(one.cookie, 0)).toEqual([]);
      expect(await starts(two.cookie, 0)).toEqual(['09:00']);
      expect(await starts(two.cookie, 7)).toEqual(['11:00']);
      const admin = await person(at.id, 'admin', [south]);
      expect(await starts(admin.cookie, 0)).toEqual([]);

      await patch(`batches/${id}`, { status: 'inactive' }, at.cookie);
      expect(await starts(two.cookie, 7)).toEqual([]);
      expect(await starts(two.cookie, 0)).toEqual(['09:00']);
    });
  });
}
