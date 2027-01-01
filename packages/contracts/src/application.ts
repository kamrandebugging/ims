import { z } from 'zod';
import { phoneSchema } from './auth.js';
import { acceptedConsentSchema, CONSENT_LANGUAGES, consentSchema } from './consent.js';
import { listQuerySchema } from './list-query.js';
import { branchQuerySchema } from './permissions.js';
import { INSTITUTE_TYPES } from './signup.js';

/** Shapes of the admission endpoints: the public form and the office. */

export const APPLICATION_STATUSES = ['new', 'approved', 'rejected'] as const;
export const APPLICATION_SOURCES = ['online', 'office'] as const;
export const GUARDIAN_RELATIONS = ['father', 'mother', 'guardian'] as const;
export const GENDERS = ['female', 'male', 'other'] as const;

const name = z.string().trim().min(2).max(100);

export const DOCUMENT_KINDS = ['photo', 'birth_certificate', 'previous_result', 'other'] as const;
export const MAX_DOCUMENTS = 5;

const dateOfBirth = z.iso
  .date()
  .refine((day) => day >= '1940-01-01' && day <= new Date().toISOString().slice(0, 10), {
    message: 'Enter a real date of birth.',
  });

/** B-Form or CNIC number, only when the institute needs it. Stored encrypted. */
const identityNumber = z
  .string()
  .trim()
  .regex(/^\d{5}-?\d{7}-?\d$/, 'Enter the 13 digits of the B-Form or CNIC.');

const address = z.string().trim().min(3).max(300);

/** What a form asks about a student. */
export const studentFields = {
  name,
  dateOfBirth,
  gender: z.enum(GENDERS).optional(),
  identityNumber: identityNumber.optional(),
};

/** What a form asks about a parent or guardian. */
export const guardianFields = {
  name,
  relation: z.enum(GUARDIAN_RELATIONS),
  phone: phoneSchema,
  email: z.email().max(254).optional(),
};

/** Fields that the office can change, each on its own. */
export const changeableFields = { name, dateOfBirth, identityNumber, address };

/** The same fields for the public form and the office. */
const applicationFields = {
  branchId: z.uuid(),
  /** The course, class or program, in the parent's words. */
  course: z.string().trim().min(1).max(100),
  student: z.strictObject(studentFields),
  guardian: z.strictObject(guardianFields),
  address: address.optional(),
  /** Files that were uploaded and checked before the form is sent. */
  documents: z
    .array(z.strictObject({ fileId: z.uuid(), kind: z.enum(DOCUMENT_KINDS) }))
    .max(MAX_DOCUMENTS)
    .refine((list) => new Set(list.map(({ fileId }) => fileId)).size === list.length, {
      message: 'List each file once.',
    })
    .default([]),
};

export const publicApplicationSchema = z.strictObject({
  ...applicationFields,
  consent: consentSchema,
});

/** Entered by office staff for a parent who is there or on the phone. */
export const officeApplicationSchema = z.strictObject({
  ...applicationFields,
  consent: consentSchema.extend({ method: z.enum(['paper', 'spoken']) }),
});

export const publicFormQuerySchema = z.object({
  language: z.enum(CONSENT_LANGUAGES).default('en'),
});

/** What the form shows before anything is entered. */
export const publicFormSchema = z.object({
  institute: z.object({
    name: z.string(),
    type: z.enum(INSTITUTE_TYPES),
    logoUrl: z.url().nullable(),
  }),
  branches: z.array(z.object({ id: z.uuid(), name: z.string(), city: z.string().nullable() })),
  /** Whether to show the field for a B-Form or CNIC number. */
  collectIdentity: z.boolean(),
  /** Show both texts, each with an empty box. Send the version back. */
  consent: z.object({
    version: z.string(),
    language: z.enum(CONSENT_LANGUAGES),
    admission: z.string(),
    whatsapp: z.string(),
  }),
});

/** Only a number to ask about: nothing that was sent comes back. */
export const applicationReceivedSchema = z.object({
  status: z.literal('received'),
  reference: z.string(),
});

export const DUPLICATE_REASONS = [
  'identity_number',
  'name_and_birth_date',
  'name_and_guardian_phone',
  'birth_date_and_guardian_phone',
] as const;

/** Somebody who may be the same child. The office compares and decides. */
export const possibleDuplicateSchema = z.object({
  kind: z.enum(['student', 'application']),
  id: z.uuid(),
  /** The student number, or the reference of an application that is still new. */
  number: z.string(),
  branchId: z.uuid(),
  name: z.string(),
  dateOfBirth: z.iso.date(),
  guardians: z.array(z.object({ name: z.string(), phone: z.string() })),
  /** What is the same. */
  reasons: z.array(z.enum(DUPLICATE_REASONS)).min(1),
});

export const applicationSchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  status: z.enum(APPLICATION_STATUSES),
  source: z.enum(APPLICATION_SOURCES),
  branchId: z.uuid(),
  course: z.string(),
  createdAt: z.iso.datetime(),
  student: z.object({
    name: z.string(),
    dateOfBirth: z.iso.date(),
    gender: z.enum(GENDERS).nullable(),
    /** The last 4 digits. The full number is never shown. */
    identityLast4: z.string().nullable(),
  }),
  guardian: z.object({
    name: z.string(),
    relation: z.enum(GUARDIAN_RELATIONS),
    phone: z.string(),
    email: z.string().nullable(),
  }),
  address: z.string().nullable(),
  /** The staff member who entered it. Null for the public form. */
  enteredBy: z.string().nullable(),
  /** Compared at this moment. Null after the decision. */
  duplicates: z
    .object({
      matches: z.array(possibleDuplicateSchema),
      /** Matches in branches that this person does not see. */
      inOtherBranches: z.int().nonnegative(),
    })
    .nullable(),
  /** Null while the application is new. */
  decision: z
    .object({
      by: z.string(),
      at: z.iso.datetime(),
      /** Why it was rejected. */
      reason: z.string().nullable(),
      student: z.object({ id: z.uuid(), studentNo: z.string() }).nullable(),
    })
    .nullable(),
  consent: acceptedConsentSchema,
  documents: z.array(
    z.object({
      fileId: z.uuid(),
      kind: z.enum(DOCUMENT_KINDS),
      contentType: z.string(),
      /** Works for 10 minutes. */
      url: z.url(),
    }),
  ),
});

export const applicationListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  status: z.enum(APPLICATION_STATUSES).optional(),
  source: z.enum(APPLICATION_SOURCES).optional(),
  course: z.string().trim().min(1).max(100).optional(),
  /** Days in Pakistan, both included. */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** Part of a name or phone number, or the reference. */
  search: z.string().trim().min(2).max(100).optional(),
  ...branchQuerySchema.shape,
});

/** One line of the list. */
export const applicationSummarySchema = z.object({
  id: z.uuid(),
  reference: z.string(),
  status: z.enum(APPLICATION_STATUSES),
  source: z.enum(APPLICATION_SOURCES),
  branchId: z.uuid(),
  course: z.string(),
  createdAt: z.iso.datetime(),
  studentName: z.string(),
  guardianName: z.string(),
  guardianPhone: z.string(),
});

export const applicationListSchema = z.object({
  data: z.array(applicationSummarySchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

export const approveApplicationSchema = z.strictObject({
  /** Needed when possible duplicates are shown: why this is another child. */
  duplicateReason: z.string().trim().min(3).max(500).optional(),
});

export const rejectApplicationSchema = z.strictObject({
  reason: z.string().trim().min(3).max(500),
});

/** Why the rejection is taken back. */
export const reopenApplicationSchema = z.strictObject({
  reason: z.string().trim().min(3).max(500),
});

export const approvedApplicationSchema = z.object({
  status: z.literal('approved'),
  student: z.object({ id: z.uuid(), studentNo: z.string() }),
});

export const rejectedApplicationSchema = z.object({ status: z.literal('rejected') });

export const reopenedApplicationSchema = z.object({ status: z.literal('new') });

export const slugSchema = z
  .string()
  .max(50)
  .regex(/^[a-z0-9-]+$/);

export type PublicApplication = z.infer<typeof publicApplicationSchema>;
export type PublicForm = z.infer<typeof publicFormSchema>;
export type PublicFormQuery = z.infer<typeof publicFormQuerySchema>;
export type OfficeApplication = z.infer<typeof officeApplicationSchema>;
export type ApplicationList = z.infer<typeof applicationListSchema>;
export type ApplicationListQuery = z.infer<typeof applicationListQuerySchema>;
export type ApprovedApplication = z.infer<typeof approvedApplicationSchema>;
export type ReopenApplication = z.infer<typeof reopenApplicationSchema>;
export type RejectApplication = z.infer<typeof rejectApplicationSchema>;
export type PossibleDuplicate = z.infer<typeof possibleDuplicateSchema>;
export type ApproveApplication = z.infer<typeof approveApplicationSchema>;
export type Application = z.infer<typeof applicationSchema>;
export type ApplicationReceived = z.infer<typeof applicationReceivedSchema>;
