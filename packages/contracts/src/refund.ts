import { z } from 'zod';
import { amountSchema } from './fee-plan.js';
import { listQuerySchema } from './list-query.js';
import { branchQuerySchema } from './permissions.js';

/** Shapes of the refund, ledger and daily check endpoints. Money is a whole number of paisa. */

export const REFUND_STATUSES = ['pending', 'approved', 'rejected'] as const;

const reason = z.string().trim().min(3).max(500);

export const createRefundSchema = z.strictObject({
  /** A part of the payment or all that is left of it. */
  amountPaisa: amountSchema,
  reason,
});

export const approveRefundSchema = z.strictObject({ note: reason.optional() });
export const rejectRefundSchema = z.strictObject({ note: reason });

export const refundSchema = z.object({
  id: z.uuid(),
  paymentId: z.uuid(),
  receiptNo: z.string(),
  branchId: z.uuid(),
  student: z.object({ id: z.uuid(), studentNo: z.string(), name: z.string() }),
  amountPaisa: z.number().int(),
  reason: z.string(),
  /** Money is given back only when it is approved. */
  status: z.enum(REFUND_STATUSES),
  requestedBy: z.string(),
  requestedAt: z.iso.datetime(),
  decision: z
    .object({ by: z.string(), at: z.iso.datetime(), note: z.string().nullable() })
    .nullable(),
});

export const refundListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  status: z.enum(REFUND_STATUSES).optional(),
  payment_id: z.uuid().optional(),
  ...branchQuerySchema.shape,
});

export const refundListSchema = z.object({
  data: z.array(refundSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

/** The entries of a payment and its refunds, the oldest first. */
export const ledgerSchema = z.object({
  data: z.array(
    z.object({
      id: z.uuid(),
      account: z.enum(['cash', 'fees', 'advance']),
      branchId: z.uuid(),
      /** One of the two is zero. */
      debitPaisa: z.number().int(),
      creditPaisa: z.number().int(),
      /** Empty for the payment itself. */
      refundId: z.uuid().nullable(),
      /** The entry that this one takes back. */
      reversesId: z.uuid().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
});

/** Something that does not add up. */
export const moneyDifferenceSchema = z.object({
  kind: z.enum([
    /** The parts of a payment are not the payment. */
    'payment_parts',
    /** The ledger says something else about a payment and its refunds. */
    'payment_ledger',
    /** An invoice has more than its total, or its status is wrong. */
    'invoice_balance',
    /** The ledger says something else about the advance that an invoice used. */
    'invoice_ledger',
    /** The cash of a branch in the ledger is not its payments without the refunds. */
    'branch_ledger',
  ]),
  /** The payment or invoice. */
  sourceId: z.uuid().nullable(),
  /** Its number, for people. */
  label: z.string(),
  expectedPaisa: z.number().int(),
  actualPaisa: z.number().int(),
});

/** The result of a day for one branch. The sums are over all time. */
export const moneyCheckSchema = z.object({
  id: z.uuid(),
  branchId: z.uuid(),
  day: z.iso.date(),
  paymentsPaisa: z.number().int(),
  refundsPaisa: z.number().int(),
  /** Paid on invoices, without what was given back. */
  allocatedPaisa: z.number().int(),
  /** What payments put in the advance balances, without what was given back. */
  advancePaisa: z.number().int(),
  /** The cash in the ledger. */
  ledgerPaisa: z.number().int(),
  /** Zero when everything matches. */
  differenceCount: z.number().int(),
  /** The first 100 of them. */
  differences: z.array(moneyDifferenceSchema),
  checkedAt: z.iso.datetime(),
});

export const moneyCheckListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  ...branchQuerySchema.shape,
});

export const moneyCheckListSchema = z.object({
  data: z.array(moneyCheckSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

export type ApproveRefund = z.infer<typeof approveRefundSchema>;
export type CreateRefund = z.infer<typeof createRefundSchema>;
export type Ledger = z.infer<typeof ledgerSchema>;
export type MoneyCheckList = z.infer<typeof moneyCheckListSchema>;
export type MoneyCheckListQuery = z.infer<typeof moneyCheckListQuerySchema>;
export type MoneyDifference = z.infer<typeof moneyDifferenceSchema>;
export type Refund = z.infer<typeof refundSchema>;
export type RefundList = z.infer<typeof refundListSchema>;
export type RefundListQuery = z.infer<typeof refundListQuerySchema>;
export type RejectRefund = z.infer<typeof rejectRefundSchema>;
