import { z } from 'zod';
import { LATE_FEE_MAX_PAISA } from './institute.js';
import { listQuerySchema } from './list-query.js';
import { branchQuerySchema } from './permissions.js';
import { JOB_STATUSES } from './student-import.js';

/** Shapes of the invoice endpoints. Money is a whole number of paisa. */

export const INVOICE_STATUSES = ['unpaid', 'partial', 'paid', 'overdue', 'cancelled'] as const;
/** late_fee is a fine. Only the owner adds one, and never the system. */
export const INVOICE_LINES = ['fee', 'admission', 'exam', 'books', 'discount', 'late_fee'] as const;

/** Makes the invoices that are missing for the month of today. */
export const generateInvoicesSchema = z.strictObject({
  /** Without it: every branch, for people who see all of them. */
  branchId: z.uuid().optional(),
});

/** The whole fine of an unpaid invoice. Zero takes it away. */
export const setFineSchema = z.strictObject({
  amountPaisa: z.number().int().min(0).max(LATE_FEE_MAX_PAISA),
});

export const invoiceListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
  /** The month, for example 2027-01. */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Write the month like 2027-01.')
    .optional(),
  student_id: z.uuid().optional(),
  ...branchQuerySchema.shape,
});

export const invoiceSchema = z.object({
  id: z.uuid(),
  invoiceNo: z.string(),
  enrollmentId: z.uuid(),
  branchId: z.uuid(),
  student: z.object({ id: z.uuid(), studentNo: z.string(), name: z.string() }),
  batch: z.object({ id: z.uuid(), name: z.string() }),
  month: z.string(),
  dueDate: z.iso.date(),
  status: z.enum(INVOICE_STATUSES),
  /** The lines together. */
  totalPaisa: z.number().int(),
  /** Paid from the advance balance of the student. */
  advanceUsedPaisa: z.number().int(),
  /** Paid with payments. */
  paidPaisa: z.number().int(),
  remainingPaisa: z.number().int(),
  createdAt: z.iso.datetime(),
});

export const invoiceDetailSchema = invoiceSchema.extend({
  /** In the order of the invoice. They add up to the total. */
  lines: z.array(
    z.object({
      kind: z.enum(INVOICE_LINES),
      /** Below zero for a discount. */
      amountPaisa: z.number().int(),
      /** Why it is this amount: joining late in the month, a discount or a part of a fee. */
      reason: z.string().nullable(),
    }),
  ),
});

export const invoiceListSchema = z.object({
  data: z.array(invoiceSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

/** What came out of a job that makes invoices. */
export const invoiceJobResultSchema = z.object({
  created: z.number().int(),
  skipped: z.object({
    /** The month had an invoice already. */
    alreadyThere: z.number().int(),
    /** Set a fee plan for their course. */
    withoutPlan: z.number().int(),
    /** For example a course fee that is charged already. */
    nothingDue: z.number().int(),
  }),
  failed: z.number().int(),
});

/** The progress of a job that makes invoices. */
export const invoiceJobSchema = z.object({
  id: z.uuid(),
  status: z.enum(JOB_STATUSES),
  /** The day that it works for. */
  day: z.iso.date(),
  /** Null: every branch. */
  branchId: z.uuid().nullable(),
  done: z.number().int(),
  total: z.number().int(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  /** Null until it has ended. */
  result: invoiceJobResultSchema.nullable(),
});

export type GenerateInvoices = z.infer<typeof generateInvoicesSchema>;
export type SetFine = z.infer<typeof setFineSchema>;
export type Invoice = z.infer<typeof invoiceSchema>;
export type InvoiceDetail = z.infer<typeof invoiceDetailSchema>;
export type InvoiceJob = z.infer<typeof invoiceJobSchema>;
export type InvoiceJobResult = z.infer<typeof invoiceJobResultSchema>;
export type InvoiceList = z.infer<typeof invoiceListSchema>;
export type InvoiceListQuery = z.infer<typeof invoiceListQuerySchema>;
