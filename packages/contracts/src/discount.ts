import { z } from 'zod';
import { amountSchema } from './fee-plan.js';
import { listQuerySchema } from './list-query.js';
import { branchQuerySchema } from './permissions.js';

/** Shapes of the discount endpoints. A discount lowers the fee, not admission, exam or books. */

export const DISCOUNT_STATUSES = ['pending', 'approved', 'rejected'] as const;
export const DISCOUNT_KINDS = ['fixed', 'percent'] as const;

const common = {
  enrollmentId: z.uuid(),
  reason: z.string().trim().min(3).max(500),
  /** Without it: today. */
  startsOn: z.iso.date().optional(),
  /** The last day. Without it: the last day of the academic session. */
  endsOn: z.iso.date().optional(),
};

/** Counts at once from an owner or admin. From an accountant it is a request. */
export const createDiscountSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('fixed'), amountPaisa: amountSchema, ...common }),
  z.strictObject({
    kind: z.literal('percent'),
    percent: z.number().int().min(1).max(100),
    ...common,
  }),
]);

const note = z.string().trim().min(3).max(500);
export const approveDiscountSchema = z.strictObject({ note: note.optional() });
export const rejectDiscountSchema = z.strictObject({ note });

export const discountListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  status: z.enum(DISCOUNT_STATUSES).optional(),
  enrollment_id: z.uuid().optional(),
  ...branchQuerySchema.shape,
});

export const discountSchema = z.object({
  id: z.uuid(),
  enrollmentId: z.uuid(),
  branchId: z.uuid(),
  student: z.object({ id: z.uuid(), studentNo: z.string(), name: z.string() }),
  kind: z.enum(DISCOUNT_KINDS),
  amountPaisa: z.number().int().nullable(),
  percent: z.number().int().nullable(),
  reason: z.string(),
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
  status: z.enum(DISCOUNT_STATUSES),
  requestedBy: z.string(),
  requestedAt: z.iso.datetime(),
  /** Null while it is pending. */
  decision: z
    .object({ by: z.string(), at: z.iso.datetime(), note: z.string().nullable() })
    .nullable(),
});

export const discountListSchema = z.object({
  data: z.array(discountSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

export type ApproveDiscount = z.infer<typeof approveDiscountSchema>;
export type CreateDiscount = z.infer<typeof createDiscountSchema>;
export type Discount = z.infer<typeof discountSchema>;
export type DiscountList = z.infer<typeof discountListSchema>;
export type DiscountListQuery = z.infer<typeof discountListQuerySchema>;
export type RejectDiscount = z.infer<typeof rejectDiscountSchema>;
