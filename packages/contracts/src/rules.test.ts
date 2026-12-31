import { describe, expect, it } from 'vitest';
import {
  publicApplicationSchema,
  updateAcademicSessionSchema,
  updateBranchSchema,
  createCourseSchema,
  updateCourseSchema,
  updateGuardianSchema,
  updateInstituteSchema,
  updateStudentSchema,
  updateSubjectSchema,
} from './index.js';

describe('a change', () => {
  it.each([
    ['a branch', updateBranchSchema],
    ['an academic session', updateAcademicSessionSchema],
    ['the institute', updateInstituteSchema],
    ['a student', updateStudentSchema],
    ['a guardian', updateGuardianSchema],
    ['a course', updateCourseSchema],
    ['a subject', updateSubjectSchema],
  ])('of %s has at least one field', (_what, schema) => {
    expect(schema.safeParse({}).error?.issues[0]?.message).toBe('Send at least one field.');
  });

  it('of the settings has at least one field too', () => {
    const { error } = updateInstituteSchema.safeParse({ settings: {} });
    expect(error?.issues[0]?.path).toEqual(['settings']);
  });
});

it('nobody applies with a date of birth in the future', () => {
  const born = (dateOfBirth: string) =>
    publicApplicationSchema
      .safeParse({ student: { name: 'New Child', dateOfBirth } })
      .error?.issues.map(({ path }) => path.join('.'));
  expect(born('2999-01-01')).toContain('student.dateOfBirth');
  expect(born('2016-05-04')).not.toContain('student.dateOfBirth');
});

it('refuses a subject that is listed twice', () => {
  const id = '01900000-0000-7000-8000-000000000001';
  expect(createCourseSchema.safeParse({ name: 'A', subjectIds: [id] }).success).toBe(true);
  expect(createCourseSchema.safeParse({ name: 'A', subjectIds: [id, id] }).success).toBe(false);
});
