import { z } from 'zod';
import { INSTITUTE_TYPES } from './signup.js';

/** Shapes of GET and PATCH /institute. */

export const instituteSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  type: z.enum(INSTITUTE_TYPES),
  /** A link that works for 10 minutes. */
  logoUrl: z.url().nullable(),
});

/** Only the fields that are sent change. The type and the web name are fixed at sign-up. */
export const updateInstituteSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(100),
    /** A checked file with the purpose "logo". Null removes the logo. */
    logoFileId: z.uuid().nullable(),
  })
  .partial()
  .refine((change) => Object.keys(change).length > 0, { message: 'Send at least one field.' });

export type Institute = z.infer<typeof instituteSchema>;
export type UpdateInstitute = z.infer<typeof updateInstituteSchema>;
