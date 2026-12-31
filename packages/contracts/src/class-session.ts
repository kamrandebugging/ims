import { z } from 'zod';
import { branchQuerySchema } from './permissions.js';

/** Shapes of the class endpoints. A class session is one class on one day. */

export const CLASS_STATUSES = ['scheduled', 'cancelled'] as const;

export const classListQuerySchema = z.strictObject({
  /** Without it: today in Pakistan. */
  date: z.iso.date().optional(),
  batch_id: z.uuid().optional(),
  ...branchQuerySchema.shape,
});

/** One change at a time: cancel, take the cancellation back, or choose a substitute. */
export const updateClassSchema = z.union([
  z.strictObject({
    status: z.literal('cancelled'),
    reason: z.string().trim().min(3).max(500),
  }),
  /** Takes the cancellation back. */
  z.strictObject({ status: z.literal('scheduled') }),
  /** Gives a teacher this one class. Null takes it back. */
  z.strictObject({ substituteId: z.uuid().nullable() }),
]);

const named = z.object({ id: z.uuid(), name: z.string() });

export const classSessionSchema = z.object({
  id: z.uuid(),
  batch: named,
  course: named,
  branchId: z.uuid(),
  room: z.string().nullable(),
  teacher: named.nullable(),
  /** Gives this class in place of the teacher. */
  substitute: named.nullable(),
  /** Who gave the class. Null until the attendance is saved. */
  taughtBy: named.nullable(),
  date: z.iso.date(),
  startsAt: z.string(),
  endsAt: z.string(),
  status: z.enum(CLASS_STATUSES),
  cancelReason: z.string().nullable(),
});

export const classListSchema = z.object({ data: z.array(classSessionSchema) });

export type ClassList = z.infer<typeof classListSchema>;
export type ClassListQuery = z.infer<typeof classListQuerySchema>;
export type ClassSession = z.infer<typeof classSessionSchema>;
export type UpdateClass = z.infer<typeof updateClassSchema>;
