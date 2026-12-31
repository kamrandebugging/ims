import { z } from 'zod';

/** Shapes of the course and subject endpoints. */

export const TEACHING_STATUSES = ['active', 'inactive'] as const;
const status = z.enum(TEACHING_STATUSES);
const name = z.string().trim().min(1).max(120);
const oneField = { message: 'Send at least one field.' };
const hasField = (change: object) => Object.keys(change).length > 0;

export const createSubjectSchema = z.strictObject({ name });
export const updateSubjectSchema = z
  .strictObject({ name, status })
  .partial()
  .refine(hasField, oneField);

const subjectIds = z
  .array(z.uuid())
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'A subject is listed twice.' });

/** A course of an academy, a class of a school or a program of a college. */
export const createCourseSchema = z.strictObject({ name, subjectIds: subjectIds.default([]) });
export const updateCourseSchema = z
  .strictObject({ name, status, subjectIds })
  .partial()
  .refine(hasField, oneField);

/** Without a status, inactive ones are listed too. */
export const teachingListQuerySchema = z.strictObject({ status: status.optional() });

export const subjectSchema = z.object({ id: z.uuid(), name: z.string(), status });
export const subjectListSchema = z.object({ data: z.array(subjectSchema) });
export const courseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** An inactive course takes no new batches. Old records keep it. */
  status,
  subjects: z.array(subjectSchema),
});
export const courseListSchema = z.object({ data: z.array(courseSchema) });

export type Course = z.infer<typeof courseSchema>;
export type CourseList = z.infer<typeof courseListSchema>;
export type CreateCourse = z.infer<typeof createCourseSchema>;
export type CreateSubject = z.infer<typeof createSubjectSchema>;
export type Subject = z.infer<typeof subjectSchema>;
export type SubjectList = z.infer<typeof subjectListSchema>;
export type TeachingListQuery = z.infer<typeof teachingListQuerySchema>;
export type UpdateCourse = z.infer<typeof updateCourseSchema>;
export type UpdateSubject = z.infer<typeof updateSubjectSchema>;
