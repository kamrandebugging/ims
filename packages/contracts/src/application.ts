import { z } from 'zod';
import { phoneSchema } from './auth.js';
import { consentSchema } from './consent.js';

/** Shapes of the admission endpoints: the public form and the office. */

export const APPLICATION_STATUSES = ['new', 'approved', 'rejected'] as const;
export const APPLICATION_SOURCES = ['online', 'office'] as const;
export const GUARDIAN_RELATIONS = ['father', 'mother', 'guardian'] as const;
export const GENDERS = ['female', 'male', 'other'] as const;

const name = z.string().trim().min(2).max(100);

export const DOCUMENT_KINDS = ['photo', 'birth_certificate', 'previous_result', 'other'] as const;
export const MAX_DOCUMENTS = 5;

/** The same fields for the public form and the office. */
const applicationFields = {
  branchId: z.uuid(),
  /** The course, class or program, in the parent's words. */
  course: z.string().trim().min(1).max(100),
  student: z.strictObject({
    name,
    dateOfBirth: z.iso
      .date()
      .refine((day) => day >= '1940-01-01' && day <= new Date().toISOString().slice(0, 10), {
        message: 'Enter a real date of birth.',
      }),
    gender: z.enum(GENDERS).optional(),
    /** B-Form or CNIC number, only when the institute needs it. Stored encrypted. */
    identityNumber: z
      .string()
      .trim()
      .regex(/^\d{5}-?\d{7}-?\d$/, 'Enter the 13 digits of the B-Form or CNIC.')
      .optional(),
  }),
  guardian: z.strictObject({
    name,
    relation: z.enum(GUARDIAN_RELATIONS),
    phone: phoneSchema,
    email: z.email().max(254).optional(),
  }),
  address: z.string().trim().min(3).max(300).optional(),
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

/** Only a number to ask about: nothing that was sent comes back. */
export const applicationReceivedSchema = z.object({
  status: z.literal('received'),
  reference: z.string(),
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

export const slugSchema = z
  .string()
  .max(50)
  .regex(/^[a-z0-9-]+$/);

export type PublicApplication = z.infer<typeof publicApplicationSchema>;
export type Application = z.infer<typeof applicationSchema>;
export type ApplicationReceived = z.infer<typeof applicationReceivedSchema>;
