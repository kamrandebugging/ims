import { z } from 'zod';
import { listQuerySchema } from './list-query.js';

/** Shapes of the academic session endpoints: a named period such as "2027-28". */

const fields = {
  name: z.string().trim().min(2).max(50),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
};

export const createAcademicSessionSchema = z.strictObject({
  ...fields,
  /** The first session of an institute is always the current one. */
  isCurrent: z.boolean().optional(),
});

/** To change the current session, make another one current. */
export const updateAcademicSessionSchema = z
  .strictObject({ ...fields, isCurrent: z.literal(true) })
  .partial()
  .refine((change) => Object.keys(change).length > 0, { message: 'Send at least one field.' });

export const academicSessionSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  isCurrent: z.boolean(),
});

export const academicSessionListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
});

export const academicSessionListSchema = z.object({
  data: z.array(academicSessionSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

export type AcademicSession = z.infer<typeof academicSessionSchema>;
export type AcademicSessionList = z.infer<typeof academicSessionListSchema>;
export type AcademicSessionListQuery = z.infer<typeof academicSessionListQuerySchema>;
export type CreateAcademicSession = z.infer<typeof createAcademicSessionSchema>;
export type UpdateAcademicSession = z.infer<typeof updateAcademicSessionSchema>;
