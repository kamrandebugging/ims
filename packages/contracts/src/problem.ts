import { z } from 'zod';

/** One wrong input field. */
export const fieldErrorSchema = z.object({
  field: z.string(),
  /** The kind of mistake, for example "too_small". */
  code: z.string(),
  message: z.string(),
});

export type FieldError = z.infer<typeof fieldErrorSchema>;

/** What every failing request answers (RFC 9457, application/problem+json). */
export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  detail: z.string(),
  /** The frontend picks the translated message with this code. */
  code: z.string(),
  requestId: z.string(),
  errors: z.array(fieldErrorSchema).optional(),
});

export type Problem = z.infer<typeof problemSchema>;
