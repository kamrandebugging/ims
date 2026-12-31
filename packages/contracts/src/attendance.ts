import { z } from 'zod';
import { CLASS_STATUSES } from './class-session.js';

/** Shapes of the attendance endpoints. */

export const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'leave'] as const;
const status = z.enum(ATTENDANCE_STATUSES);

/** The whole class at once: everybody who is enrolled on that day, each one time. */
export const saveAttendanceSchema = z.strictObject({
  records: z
    .array(z.strictObject({ enrollmentId: z.uuid(), status }))
    .min(1)
    .max(1000)
    .refine((all) => new Set(all.map(({ enrollmentId }) => enrollmentId)).size === all.length, {
      message: 'A student is listed twice.',
    }),
});

export const attendanceRecordSchema = z.object({ id: z.uuid(), status });

export const attendanceLockSchema = z.object({
  /** The last day on which the teacher can change the list. */
  teacherUntil: z.iso.date(),
  locked: z.boolean(),
  /** Whether the person who asks can still change it. */
  canChange: z.boolean(),
  /** After the lock an admin changes one student at a time and says why. */
  needsReason: z.boolean(),
});

export const attendanceSheetSchema = z.object({
  id: z.uuid(),
  date: z.iso.date(),
  startsAt: z.string(),
  endsAt: z.string(),
  status: z.enum(CLASS_STATUSES),
  /** Null until the attendance is saved. */
  savedAt: z.iso.datetime().nullable(),
  lock: attendanceLockSchema,
  students: z.array(
    z.object({
      enrollmentId: z.uuid(),
      student: z.object({ id: z.uuid(), studentNo: z.string(), name: z.string() }),
      record: attendanceRecordSchema.nullable(),
    }),
  ),
});

export type AttendanceLock = z.infer<typeof attendanceLockSchema>;
export type AttendanceSheet = z.infer<typeof attendanceSheetSchema>;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export type SaveAttendance = z.infer<typeof saveAttendanceSchema>;
