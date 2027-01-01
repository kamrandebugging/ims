import { z } from 'zod';
import { TEACHING_STATUSES } from './course.js';
import { listQuerySchema } from './list-query.js';
import { branchQuerySchema } from './permissions.js';

/** Shapes of the batch endpoints. A batch is also a section of a school or a semester group. */

export const BATCH_KINDS = ['batch', 'section', 'semester'] as const;
const status = z.enum(TEACHING_STATUSES);

const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Write the time with 24 hours, such as 16:30.');

export const batchTimeSchema = z
  .strictObject({
    /** 1 is Monday and 7 is Sunday. */
    weekday: z.number().int().min(1).max(7),
    startsAt: clock,
    endsAt: clock,
  })
  .refine(({ startsAt, endsAt }) => endsAt > startsAt, {
    path: ['endsAt'],
    message: 'The end must be after the start.',
  });

/** Whether two weekly times have some minutes in common. */
export const timesOverlap = (one: BatchTime, two: BatchTime): boolean =>
  one.weekday === two.weekday && one.startsAt < two.endsAt && two.startsAt < one.endsAt;

const times = z
  .array(batchTimeSchema)
  .max(50)
  .refine((all) => !all.some((one, i) => all.slice(i + 1).some((two) => timesOverlap(one, two))), {
    message: 'Two of the times overlap.',
  });

const fields = {
  name: z.string().trim().min(1).max(120),
  /** Staff who teach. See GET /staff for the ids. */
  teacherId: z.uuid().nullable(),
  room: z.string().trim().min(1).max(60).nullable(),
  capacity: z.number().int().min(1).max(1000),
  times,
};

/**
 * Yes to "Is this a combined lecture?". Without it, a batch whose teacher has another batch
 * at the same time is refused with TEACHER_BUSY.
 */
const combined = z.boolean();

export const createBatchSchema = z.strictObject({
  ...fields,
  courseId: z.uuid(),
  academicSessionId: z.uuid(),
  branchId: z.uuid(),
  /** Without it, the kind that fits the institute. */
  kind: z.enum(BATCH_KINDS).optional(),
  combined: combined.optional(),
  teacherId: fields.teacherId.default(null),
  room: fields.room.default(null),
  times: times.default([]),
});

/** The course, session and branch never change: old records need them. */
export const updateBatchSchema = z
  .strictObject({ ...fields, status, combined })
  .partial()
  .refine((change) => Object.keys(change).length > 0, { message: 'Send at least one field.' });

export const batchListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  status: status.optional(),
  course_id: z.uuid().optional(),
  academic_session_id: z.uuid().optional(),
  ...branchQuerySchema.shape,
});

const named = z.object({ id: z.uuid(), name: z.string() });

export const batchSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: z.enum(BATCH_KINDS),
  status,
  branchId: z.uuid(),
  course: named,
  academicSession: named,
  teacher: named.nullable(),
  room: z.string().nullable(),
  capacity: z.number().int(),
  places: z.object({ used: z.number().int(), free: z.number().int() }),
  times: z.array(batchTimeSchema),
  /** Times at which the teacher has another batch too. */
  warnings: z.array(
    z.object({
      code: z.literal('TEACHER_BUSY'),
      /** The other batch. Null when it is in a branch that this person does not see. */
      batch: named.nullable(),
      time: batchTimeSchema,
      /** A person said that the two are taught together. */
      combined: z.boolean(),
    }),
  ),
});

export const batchListSchema = z.object({
  data: z.array(batchSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

export type Batch = z.infer<typeof batchSchema>;
export type BatchKind = (typeof BATCH_KINDS)[number];
export type BatchList = z.infer<typeof batchListSchema>;
export type BatchListQuery = z.infer<typeof batchListQuerySchema>;
export type BatchTime = z.infer<typeof batchTimeSchema>;
export type CreateBatch = z.infer<typeof createBatchSchema>;
export type UpdateBatch = z.infer<typeof updateBatchSchema>;
