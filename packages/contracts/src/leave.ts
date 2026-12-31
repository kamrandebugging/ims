import { z } from 'zod';
import { listQuerySchema } from './list-query.js';

/** Shapes of the leave endpoints. */

export const LEAVE_STATUSES = ['pending', 'approved', 'rejected'] as const;
export const MAX_LEAVE_DAYS = 60;

const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;

export const requestLeaveSchema = z
  .strictObject({
    studentId: z.uuid(),
    fromDate: z.iso.date(),
    /** The last day of the leave. The same day for one day. */
    toDate: z.iso.date(),
    reason: z.string().trim().min(3).max(500),
  })
  .refine(({ fromDate, toDate }) => toDate >= fromDate, {
    path: ['toDate'],
    message: 'The last day must not be before the first day.',
  })
  .refine(({ fromDate, toDate }) => days(fromDate, toDate) <= MAX_LEAVE_DAYS, {
    path: ['toDate'],
    message: `A leave can have ${MAX_LEAVE_DAYS} days.`,
  });

/** What the parent reads about the decision. */
const note = z.string().trim().min(3).max(500);
export const approveLeaveSchema = z.strictObject({ note: note.optional() });
export const rejectLeaveSchema = z.strictObject({ note });

export const leaveListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  status: z.enum(LEAVE_STATUSES).optional(),
  student_id: z.uuid().optional(),
});

export const leaveSchema = z.object({
  id: z.uuid(),
  student: z.object({ id: z.uuid(), studentNo: z.string(), name: z.string() }),
  fromDate: z.iso.date(),
  toDate: z.iso.date(),
  reason: z.string(),
  status: z.enum(LEAVE_STATUSES),
  requestedAt: z.iso.datetime(),
  /** Null while it is pending. */
  decision: z
    .object({ by: z.string(), at: z.iso.datetime(), note: z.string().nullable() })
    .nullable(),
});

export const leaveListSchema = z.object({
  data: z.array(leaveSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

export type ApproveLeave = z.infer<typeof approveLeaveSchema>;
export type RejectLeave = z.infer<typeof rejectLeaveSchema>;
export type Leave = z.infer<typeof leaveSchema>;
export type LeaveList = z.infer<typeof leaveListSchema>;
export type LeaveListQuery = z.infer<typeof leaveListQuerySchema>;
export type RequestLeave = z.infer<typeof requestLeaveSchema>;
