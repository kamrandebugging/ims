import { z } from 'zod';
import { amountSchema } from './fee-plan.js';
import { INVOICE_STATUSES } from './invoice.js';
import { listQuerySchema } from './list-query.js';
import { branchQuerySchema } from './permissions.js';

/** Shapes of the payment endpoints. Money is a whole number of paisa. */

/** The header that makes a request count once. A screen makes a new one for each form. */
export const idempotencyKeySchema = z
  .string()
  .regex(/^[\w.:-]{8,100}$/, 'Use 8 to 100 letters, digits, dots, colons or dashes.');

const unique = (ids: string[]) => new Set(ids).size === ids.length;

/** Used for the preview and for saving, so both give the same result. */
export const cashPaymentSchema = z.strictObject({
  /** One child, or several of one family. Extra money goes to the first. */
  studentIds: z.array(z.uuid()).min(1).max(10).refine(unique, { message: 'List each once.' }),
  amountPaisa: amountSchema,
  /** The day that the money was taken. Without it: today. */
  paidOn: z.iso.date().optional(),
  /** Paid first, in this order. The rest goes to the oldest invoices. */
  invoiceIds: z.array(z.uuid()).max(50).refine(unique, { message: 'List each once.' }).optional(),
});

const student = z.object({ id: z.uuid(), studentNo: z.string(), name: z.string() });

/** What a payment would do. Nothing is saved. */
export const cashPreviewSchema = z.object({
  amountPaisa: z.number().int(),
  /** Every unpaid invoice, also one that gets nothing. */
  invoices: z.array(
    z.object({
      id: z.uuid(),
      invoiceNo: z.string(),
      student,
      month: z.string(),
      dueDate: z.iso.date(),
      remainingPaisa: z.number().int(),
      /** What this payment puts on it, and what is left after that. */
      paysPaisa: z.number().int(),
      leftPaisa: z.number().int(),
      statusAfter: z.enum(INVOICE_STATUSES),
    }),
  ),
  /** More than is owed. It pays the next invoices. */
  advancePaisa: z.number().int(),
});

export const paymentSchema = z.object({
  id: z.uuid(),
  receiptNo: z.string(),
  source: z.enum(['cash', 'online']).meta({ description: 'How the money came.' }),
  /** A new value here would break older clients, so it stays as it was. */
  method: z.literal('cash').meta({
    deprecated: true,
    description: 'Says nothing: it is always cash, also for an online payment. Read source.',
  }),
  /** The payment gateway and its transaction number. Null for cash. */
  gateway: z.string().nullable(),
  transactionId: z.string().nullable(),
  amountPaisa: z.number().int(),
  paidOn: z.iso.date(),
  /** The person who took the money. For an online payment: "Online payment". */
  receivedBy: z.string(),
  branchId: z.uuid(),
  students: z.array(student),
  invoices: z.array(
    z.object({
      id: z.uuid(),
      invoiceNo: z.string(),
      studentId: z.uuid(),
      month: z.string(),
      paidPaisa: z.number().int(),
    }),
  ),
  advancePaisa: z.number().int(),
  /** Given back since then. The amounts above stay as the receipt shows them. */
  refundedPaisa: z.number().int(),
  createdAt: z.iso.datetime(),
});

export const paymentListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  student_id: z.uuid().optional(),
  /** The day that the money was taken. */
  paid_on: z.iso.date().optional(),
  ...branchQuerySchema.shape,
});

export const paymentListSchema = z.object({
  data: z.array(paymentSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

/** A link to the PDF. */
export const receiptLinkSchema = z.object({ url: z.url(), expiresAt: z.iso.datetime() });

/** What a student owes and has in advance. */
export const studentBalanceSchema = z.object({
  studentId: z.uuid(),
  owedPaisa: z.number().int(),
  advancePaisa: z.number().int(),
  /** The unpaid invoices, the oldest first. */
  invoices: z.array(
    z.object({
      id: z.uuid(),
      invoiceNo: z.string(),
      month: z.string(),
      dueDate: z.iso.date(),
      remainingPaisa: z.number().int(),
    }),
  ),
});

export type CashPayment = z.infer<typeof cashPaymentSchema>;
export type CashPreview = z.infer<typeof cashPreviewSchema>;
export type Payment = z.infer<typeof paymentSchema>;
export type PaymentList = z.infer<typeof paymentListSchema>;
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;
export type ReceiptLink = z.infer<typeof receiptLinkSchema>;
export type StudentBalance = z.infer<typeof studentBalanceSchema>;
