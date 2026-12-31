import { describe, expect, it } from 'vitest';
import {
  publicApplicationSchema,
  updateAcademicSessionSchema,
  updateBranchSchema,
  createCourseSchema,
  requestLeaveSchema,
  saveAttendanceSchema,
  updateBatchSchema,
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
    ['a batch', updateBatchSchema],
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

it('refuses times that end before they start, or that overlap', () => {
  const allowed = (...times: [number, string, string][]) =>
    updateBatchSchema.safeParse({
      times: times.map(([weekday, startsAt, endsAt]) => ({ weekday, startsAt, endsAt })),
    }).success;
  expect(allowed([1, '09:00', '10:00'], [1, '10:00', '11:00'], [2, '09:30', '10:30'])).toBe(true);
  expect(allowed([1, '09:00', '10:00'], [1, '09:30', '10:30'])).toBe(false);
  expect(allowed([1, '10:00', '09:00'])).toBe(false);
  expect(allowed([1, '24:00', '25:00'])).toBe(false);
});

it('takes each student once in the attendance of a class', () => {
  const record = { enrollmentId: '01900000-0000-7000-8000-000000000001', status: 'late' };
  expect(saveAttendanceSchema.safeParse({ records: [record] }).success).toBe(true);
  expect(saveAttendanceSchema.safeParse({ records: [record, record] }).success).toBe(false);
});

it('refuses a leave that ends before it starts or is too long', () => {
  const allowed = (fromDate: string, toDate: string) =>
    requestLeaveSchema.safeParse({
      studentId: '01900000-0000-7000-8000-000000000001',
      fromDate,
      toDate,
      reason: 'A wedding',
    }).success;
  expect(allowed('2027-01-01', '2027-01-01')).toBe(true);
  expect(allowed('2027-01-01', '2027-03-01')).toBe(true);
  expect(allowed('2027-01-01', '2027-03-02')).toBe(false);
  expect(allowed('2027-01-02', '2027-01-01')).toBe(false);
});
