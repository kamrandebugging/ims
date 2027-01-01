import { z } from 'zod';
import { INSTITUTE_TYPES } from './signup.js';

/** Money is a whole number of paisa: Rs 200 is 20000. */
export const LATE_FEE_MAX_PAISA = 10_000_000;

/** 28 at most, so that every month has the day. */
const dayOfMonth = z.number().int().min(1).max(28);

const editableSettings = {
  /** Invoices are made on this day, for that month. */
  invoiceDay: dayOfMonth,
  /** In the same month, so not before the invoice day. */
  dueDay: dayOfMonth,
  /** Both have no effect any more: only the owner adds a fine, on PUT /invoices/:id/fine. */
  graceDays: z.number().int().min(0).max(60).meta({ deprecated: true }),
  lateFeePaisa: z
    .number()
    .int()
    .min(1)
    .max(LATE_FEE_MAX_PAISA)
    .nullable()
    .meta({ deprecated: true }),
  /** Someone who joins up to this day pays the full month. */
  fullFeeUntilDay: dayOfMonth,
  /** The part of the fee for joining later in the month. */
  lateJoinPercent: z.number().int().min(0).max(100),
  paymentOrder: z.enum(['oldest_first', 'chosen_by_staff']),
  /** Use an advance balance for the next invoice without asking. */
  applyAdvance: z.boolean(),
  /** Ask for B-Form and CNIC numbers. Off until the institute needs them. */
  collectIdentity: z.boolean(),
  /** The letters before a student number: A gives A-0012. For students added from now on. */
  studentNoPrefix: z.string().regex(/^[A-Z]{1,6}$/, 'Use 1 to 6 capital letters.'),
};

export const settingsSchema = z.object({
  grouping: z.enum(['course_batch', 'class_section', 'program_semester']),
  feeBasis: z.enum(['course', 'monthly', 'semester']),
  attendanceMode: z.enum(['batch', 'daily', 'lecture']),
  examStyle: z.enum(['tests', 'terms', 'midterm_final']),
  ...editableSettings,
});

/** Shapes of GET and PATCH /institute. */

export const instituteSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  type: z.enum(INSTITUTE_TYPES),
  /** A link that works for 10 minutes. */
  logoUrl: z.url().nullable(),
  settings: settingsSchema,
});

/** Only the fields that are sent change. The type and the web name are fixed at sign-up. */
export const updateInstituteSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(100),
    /** A checked file with the purpose "logo". Null removes the logo. */
    logoFileId: z.uuid().nullable(),
    /** Used from now on. An invoice or student number that exists never changes. */
    settings: z
      .strictObject(editableSettings)
      .partial()
      .refine((change) => Object.keys(change).length > 0, { message: 'Send at least one field.' }),
  })
  .partial()
  .refine((change) => Object.keys(change).length > 0, { message: 'Send at least one field.' });

export type Institute = z.infer<typeof instituteSchema>;
export type UpdateInstitute = z.infer<typeof updateInstituteSchema>;
