import type { Course, CourseList, Subject, SubjectList } from '@ims/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { InstituteWorld } from './institute-scenarios.js';
import { studentClient } from './student-scenarios.js';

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
  return { ...client, post, patch, put, get, addSubject, addCourse, courses, subjects };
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
