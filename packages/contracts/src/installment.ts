import { z } from 'zod';
import { amountSchema } from './fee-plan.js';

/** Shapes of the installment endpoints: a course or semester fee that is paid in parts. */

export const MAX_INSTALLMENTS = 24;

/**
 * The whole list each time. Without amounts the fee is split evenly. An empty list means
 * that the fee is not split any more.
 */
export const setInstallmentsSchema = z.strictObject({
  parts: z
    .array(z.strictObject({ dueDate: z.iso.date(), amountPaisa: amountSchema.optional() }))
    .max(MAX_INSTALLMENTS)
    .refine((all) => all.length !== 1, { message: 'Send at least two parts, or none.' })
    .refine((all) => new Set(all.map(({ dueDate }) => dueDate)).size === all.length, {
      message: 'Two parts have the same due date.',
    })
    .refine((all) => new Set(all.map((part) => part.amountPaisa === undefined)).size <= 1, {
      message: 'Send the amount of every part, or of none.',
    }),
});

export const installmentsSchema = z.object({
  enrollmentId: z.uuid(),
  /** The fee before discounts. Zero when it is not split. */
  totalPaisa: z.number().int(),
  paidPaisa: z.number().int(),
  remainingPaisa: z.number().int(),
  /** In the order of the due dates. */
  parts: z.array(
    z.object({
      id: z.uuid(),
      number: z.number().int(),
      dueDate: z.iso.date(),
      amountPaisa: z.number().int(),
      status: z.enum(['paid', 'unpaid']),
      paidAt: z.iso.datetime().nullable(),
    }),
  ),
});

export type Installments = z.infer<typeof installmentsSchema>;
export type SetInstallments = z.infer<typeof setInstallmentsSchema>;
