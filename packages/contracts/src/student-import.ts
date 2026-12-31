import { z } from 'zod';

/** Shapes of the import of students from Excel. */

export const EXCEL_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const IMPORT_LIMITS = { maxBytes: 1024 * 1024, maxRows: 2000 } as const;

/** The columns of the template. The names also say which column has a problem. */
export const IMPORT_COLUMNS = [
  'student_name',
  'date_of_birth',
  'gender',
  'identity_number',
  'guardian_name',
  'relation',
  'guardian_phone',
  'guardian_email',
  'address',
  'course',
  'batch',
] as const;

export const IMPORT_PROBLEMS = [
  'required',
  'not_valid',
  'date_not_valid',
  'phone_not_valid',
  'identity_not_collected',
  'batch_unknown',
  'batch_not_clear',
  'batch_full',
  'twice_in_file',
  'already_here',
] as const;

export const importUploadSchema = z.strictObject({
  /** The exact size. The link accepts no other. */
  sizeBytes: z.number().int().min(1).max(IMPORT_LIMITS.maxBytes),
});

export const importRequestSchema = z.strictObject({
  /** The uploaded file. */
  fileId: z.uuid(),
  /** All the students of one file join this branch. */
  branchId: z.uuid(),
});

export const importProblemSchema = z.object({
  /** The row number in Excel. */
  row: z.number().int(),
  /** Null when the problem is the whole row. */
  column: z.enum(IMPORT_COLUMNS).nullable(),
  code: z.enum(IMPORT_PROBLEMS),
  /** In English. Screens translate the code. */
  message: z.string(),
});

export const importCheckSchema = z.object({
  rows: z.number().int(),
  /** Rows that an import would add. */
  ready: z.number().int(),
  /** Rows to correct. */
  invalid: z.number().int(),
  /** Rows of students who are here already, or twice in the file. An import skips them. */
  duplicates: z.number().int(),
  problems: z.array(importProblemSchema),
});

export type ImportCheck = z.infer<typeof importCheckSchema>;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];
export type ImportProblem = z.infer<typeof importProblemSchema>;
export type ImportRequest = z.infer<typeof importRequestSchema>;
export type ImportUpload = z.infer<typeof importUploadSchema>;
