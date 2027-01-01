import { z } from 'zod';
import { GENDERS, GUARDIAN_RELATIONS } from './application.js';

/** Shapes of the import of students from Excel. */

export const EXCEL_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const IMPORT_LIMITS = { maxBytes: 1024 * 1024, maxRows: 2000 } as const;

/** The columns that can have a problem. */
const DATA_COLUMNS = [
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
/** The columns of the template. */
export const IMPORT_COLUMNS = ['admission_number', ...DATA_COLUMNS] as const;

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
/**
 * Says more than the code. It is a field of its own, because a new code would break apps
 * that know the old codes.
 */
export const IMPORT_REASONS = ['number_unknown', 'maybe_here'] as const;

export const IMPORT_MESSAGES: Record<
  Exclude<(typeof IMPORT_PROBLEMS)[number], 'not_valid'> | (typeof IMPORT_REASONS)[number],
  string
> = {
  required: 'Fill in this field.',
  date_not_valid: 'Write a real date of birth, such as 25/04/2015.',
  phone_not_valid: 'Write a phone number in Pakistan, such as 0300 0000000.',
  identity_not_collected: 'This institute does not collect these numbers. Leave it empty.',
  batch_unknown: 'There is no active batch with this course and name in the branch.',
  batch_not_clear: 'More than one batch has this course and name. Add the student by hand.',
  batch_full: 'The batch has no free place for this student.',
  twice_in_file: 'The same student is in an earlier row.',
  already_here: 'This student is here already.',
  number_unknown: 'No student has this number. Leave it empty for a new student.',
  maybe_here:
    'A student with this birth date and guardian phone is here already. Is it the same child?',
};

export const importUploadSchema = z.strictObject({
  /** The exact size. The link accepts no other. */
  sizeBytes: z.number().int().min(1).max(IMPORT_LIMITS.maxBytes),
});

export const importRequestSchema = z.strictObject({
  /** The uploaded file. */
  fileId: z.uuid(),
  /** All the students of one file join this branch. */
  branchId: z.uuid(),
  /** What a person says about each row with the reason maybe_here. */
  answers: z
    .array(z.strictObject({ row: z.number().int(), sameChild: z.boolean() }))
    .max(IMPORT_LIMITS.maxRows)
    .optional(),
});

export const importProblemSchema = z.object({
  /** The row number in Excel. */
  row: z.number().int(),
  /** Null when the problem is the whole row. */
  column: z.enum(DATA_COLUMNS).nullable(),
  code: z.enum(IMPORT_PROBLEMS),
  /** number_unknown with not_valid, and maybe_here with already_here. */
  reason: z.enum(IMPORT_REASONS).optional(),
  /** In English. Screens translate the code. */
  message: z.string(),
  /** With maybe_here: the student to compare. Missing when it is in a branch you do not see. */
  match: z.object({ studentNo: z.string(), name: z.string() }).optional(),
});

export const importCheckSchema = z.object({
  rows: z.number().int(),
  /** Rows that an import would add. */
  ready: z.number().int(),
  /** Rows to correct. */
  invalid: z.number().int(),
  /** Rows of students who are here already, or twice in the file. An import skips them. */
  duplicates: z.number().int(),
  /** Rows with the reason maybe_here. An import needs an answer for each. */
  doubtful: z.number().int(),
  problems: z.array(importProblemSchema),
});

/** What an import saves for the worker: a checked row, with the identity number encrypted. */
export const importDataSchema = z.object({
  student: z.object({
    name: z.string(),
    dateOfBirth: z.iso.date(),
    gender: z.enum(GENDERS).nullable(),
    address: z.string().nullable(),
    identitySealed: z.string().optional(),
    identityHash: z.string().optional(),
    identityLast4: z.string().optional(),
  }),
  guardian: z.object({
    name: z.string(),
    relation: z.enum(GUARDIAN_RELATIONS),
    phone: z.string(),
    email: z.string().nullable(),
  }),
  batchId: z.uuid().nullable(),
  /** A person said that this is not the student with the same birth date and phone. */
  otherChild: z.boolean().optional(),
});

export const JOB_STATUSES = ['waiting', 'running', 'done', 'failed'] as const;

export const jobStartedSchema = z.object({ jobId: z.uuid() });

/** The progress of background work, and what came out of it. */
export const jobProgressSchema = z.object({
  id: z.uuid(),
  kind: z.literal('student.import'),
  status: z.enum(JOB_STATUSES),
  done: z.number().int(),
  total: z.number().int(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  result: z.object({
    imported: z.number().int(),
    /** Here already, or without a place in the batch. */
    skipped: z.number().int(),
    /** Rows to correct. Put them in a new file. */
    invalid: z.number().int(),
    problems: z.array(importProblemSchema),
  }),
});

export type ImportData = z.infer<typeof importDataSchema>;
export type JobProgress = z.infer<typeof jobProgressSchema>;
export type JobStarted = z.infer<typeof jobStartedSchema>;
export type ImportCheck = z.infer<typeof importCheckSchema>;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];
export type ImportProblem = z.infer<typeof importProblemSchema>;
export type ImportRequest = z.infer<typeof importRequestSchema>;
export type ImportUpload = z.infer<typeof importUploadSchema>;
