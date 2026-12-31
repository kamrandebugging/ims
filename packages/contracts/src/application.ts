import { z } from 'zod';
import { phoneSchema } from './auth.js';
import { consentSchema } from './consent.js';

/** Shapes of the admission endpoints: the public form and the office. */

export const APPLICATION_STATUSES = ['new', 'approved', 'rejected'] as const;
export const APPLICATION_SOURCES = ['online', 'office'] as const;
export const GUARDIAN_RELATIONS = ['father', 'mother', 'guardian'] as const;
export const GENDERS = ['female', 'male', 'other'] as const;

const name = z.string().trim().min(2).max(100);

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

export const slugSchema = z
  .string()
  .max(50)
  .regex(/^[a-z0-9-]+$/);

export type PublicApplication = z.infer<typeof publicApplicationSchema>;
export type ApplicationReceived = z.infer<typeof applicationReceivedSchema>;
