import { z } from 'zod';
import { codeSchema, passwordSchema, phoneSchema } from './auth.js';

/** Shapes of the sign-up endpoints: a new owner creates an institute. */

export const INSTITUTE_TYPES = ['academy', 'school', 'college'] as const;
export type InstituteType = (typeof INSTITUTE_TYPES)[number];

const name = z.string().trim().min(2).max(100);

export const signupCodeSchema = z.strictObject({ phone: phoneSchema });

export const signupSchema = z.strictObject({
  phone: phoneSchema,
  /** The code that was sent to the phone. */
  code: codeSchema,
  /** The password of the account, when the phone number already has one. */
  password: passwordSchema,
  ownerName: name,
  institute: z.strictObject({
    name,
    /** The institute's name in web addresses, for example "city-academy". */
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(3)
      .max(50)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use letters, numbers and single hyphens.'),
    type: z.enum(INSTITUTE_TYPES),
  }),
  branch: z.strictObject({ name, city: name.optional() }),
});

export const signedUpSchema = z.object({
  institute: z.object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    type: z.enum(INSTITUTE_TYPES),
  }),
  branch: z.object({ id: z.uuid(), name: z.string() }),
});

export type SignupCode = z.infer<typeof signupCodeSchema>;
export type Signup = z.infer<typeof signupSchema>;
export type SignedUp = z.infer<typeof signedUpSchema>;
