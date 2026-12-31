import { z } from 'zod';
import { ENROLLMENT_STATUSES, STUDENT_STATUSES } from './student.js';

/** Shapes of the enrolment endpoints: who is in which batch, and since when. */

const reason = z.string().trim().min(3).max(500);

export const enrollSchema = z.strictObject({
  studentId: z.uuid(),
  /** The first day in the batch. Without it: today, or the first day of the session. */
  startedOn: z.iso.date().optional(),
});

/** The day is the first one that no longer belongs to the old batch. */
export const transferSchema = z.strictObject({
  batchId: z.uuid(),
  date: z.iso.date().optional(),
  reason,
});

export const leaveBatchSchema = z.strictObject({ date: z.iso.date().optional(), reason });

export const enrollmentSchema = z.object({
  id: z.uuid(),
  batchId: z.uuid(),
  student: z.object({
    id: z.uuid(),
    studentNo: z.string(),
    name: z.string(),
    status: z.enum(STUDENT_STATUSES),
  }),
  status: z.enum(ENROLLMENT_STATUSES),
  startedOn: z.iso.date(),
  /** The first day that is not in this batch any more. */
  endedOn: z.iso.date().nullable(),
  reason: z.string().nullable(),
});

/** Everybody in the batch, in the order of the names. */
export const enrollmentListSchema = z.object({ data: z.array(enrollmentSchema) });

/** "all" also lists the ones who left or moved. */
export const enrollmentListQuerySchema = z.strictObject({
  status: z.enum(['active', 'all']).default('active'),
});

export type Enroll = z.infer<typeof enrollSchema>;
export type Enrollment = z.infer<typeof enrollmentSchema>;
export type EnrollmentList = z.infer<typeof enrollmentListSchema>;
export type EnrollmentListQuery = z.infer<typeof enrollmentListQuerySchema>;
export type LeaveBatch = z.infer<typeof leaveBatchSchema>;
export type Transfer = z.infer<typeof transferSchema>;
