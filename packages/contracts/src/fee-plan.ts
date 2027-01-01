import { z } from 'zod';
import { listQuerySchema } from './list-query.js';

/** Shapes of the fee plan endpoints. Money is a whole number of paisa: Rs 2,500 is 250000. */

/** Rs 10 million. Far below the largest exact number. */
export const MAX_FEE_PAISA = 1_000_000_000;
export const amountSchema = z.number().int().min(1).max(MAX_FEE_PAISA);

export const FEE_FREQUENCIES = ['monthly', 'course', 'semester'] as const;
/** Charged once for an enrolment, beside the fee. */
export const FEE_ITEMS = ['admission', 'exam', 'books'] as const;

const itemSchema = z.strictObject({ kind: z.enum(FEE_ITEMS), amountPaisa: amountSchema });

export const createFeePlanSchema = z
  .strictObject({
    /** For every batch of the course. */
    courseId: z.uuid().optional(),
    /** Only for this batch. It counts before the plan of the course. */
    batchId: z.uuid().optional(),
    /** Without it, the one that fits the institute: see feeBasis in its settings. */
    frequency: z.enum(FEE_FREQUENCIES).optional(),
    /** For a month, the whole course or a semester. */
    amountPaisa: amountSchema,
    /** From this day on. Invoices that exist stay the same. */
    startsOn: z.iso.date(),
    items: z
      .array(itemSchema)
      .refine((all) => new Set(all.map(({ kind }) => kind)).size === all.length, {
        message: 'List each item once.',
      })
      .default([]),
  })
  .refine(({ courseId, batchId }) => (courseId === undefined) !== (batchId === undefined), {
    path: ['courseId'],
    message: 'Send either a course or a batch.',
  });

export const feePlanListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  course_id: z.uuid().optional(),
  batch_id: z.uuid().optional(),
});

const named = z.object({ id: z.uuid(), name: z.string() });

export const feePlanSchema = z.object({
  id: z.uuid(),
  course: named,
  /** Null: for the whole course. */
  batch: named.nullable(),
  frequency: z.enum(FEE_FREQUENCIES),
  amountPaisa: z.number().int(),
  startsOn: z.iso.date(),
  items: z.array(z.object({ kind: z.enum(FEE_ITEMS), amountPaisa: z.number().int() })),
  createdAt: z.iso.datetime(),
});

/** The newest first. Old plans stay in the list. */
export const feePlanListSchema = z.object({
  data: z.array(feePlanSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

/** Without a date: today. */
export const studentFeeQuerySchema = z.strictObject({ date: z.iso.date().optional() });

/** What one student pays in one batch, by the rules of one day. */
export const studentFeeSchema = z.object({
  enrollmentId: z.uuid(),
  date: z.iso.date(),
  feePlanId: z.uuid(),
  frequency: z.enum(FEE_FREQUENCIES),
  feePaisa: z.number().int(),
  /** The approved discounts of this day, and what each takes off the fee. */
  discounts: z.array(z.object({ id: z.uuid(), amountPaisa: z.number().int() })),
  discountPaisa: z.number().int(),
  /** The fee without the discounts. */
  netPaisa: z.number().int(),
  /** Charged once, with the first invoice. Discounts do not touch them. */
  items: feePlanSchema.shape.items,
});

export type CreateFeePlan = z.infer<typeof createFeePlanSchema>;
export type FeeFrequency = (typeof FEE_FREQUENCIES)[number];
export type FeeItem = (typeof FEE_ITEMS)[number];
export type FeePlan = z.infer<typeof feePlanSchema>;
export type FeePlanList = z.infer<typeof feePlanListSchema>;
export type FeePlanListQuery = z.infer<typeof feePlanListQuerySchema>;
export type StudentFee = z.infer<typeof studentFeeSchema>;
export type StudentFeeQuery = z.infer<typeof studentFeeQuerySchema>;
