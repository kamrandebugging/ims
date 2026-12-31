import { z } from 'zod';

/** Shapes of the login endpoints. See the login design. */

/** An email address or a phone number, as the person types it. */
const identifier = z.string().trim().min(3).max(254);
export const passwordSchema = z.string().min(1).max(256);
const ticket = z.string().min(1).max(600);
export const codeSchema = z.string().regex(/^\d{6}$/, 'The code has 6 digits.');

export const loginSchema = z.strictObject({ identifier, password: passwordSchema });

export const totpSetupSchema = z.strictObject({ ticket });

export const secondFactorSchema = z.strictObject({
  ticket,
  code: codeSchema,
  /** Do not ask for the code again on this device. */
  trustDevice: z.boolean().optional(),
});

export const forgotPasswordSchema = z.strictObject({ identifier });

export const resetPasswordSchema = z.strictObject({
  token: z.string().min(1).max(200),
  password: passwordSchema,
});

/** Parents and students: a code to the phone, no password. */
export const phoneSchema = z
  .string()
  .trim()
  .max(30)
  .regex(/^\+?[\d\s()-]{7,}$/, 'Enter a phone number.');

export const codeRequestSchema = z.strictObject({ phone: phoneSchema });
export const codeVerifySchema = z.strictObject({ phone: phoneSchema, code: codeSchema });

export type CodeRequest = z.infer<typeof codeRequestSchema>;
export type CodeVerify = z.infer<typeof codeVerifySchema>;
export type Login = z.infer<typeof loginSchema>;
export type SecondFactor = z.infer<typeof secondFactorSchema>;
export type ResetPassword = z.infer<typeof resetPasswordSchema>;

export const loginResultSchema = z.object({
  /**
   * "second_factor": send the code with the ticket. "set_up_authenticator": ask for the
   * authenticator key first. "signed_in": this device is already trusted.
   */
  status: z.enum(['second_factor', 'set_up_authenticator', 'signed_in']),
  method: z.enum(['authenticator', 'message_code']).optional(),
  ticket: z.string().optional(),
});

export const authenticatorKeySchema = z.object({
  /** For typing by hand. */
  secret: z.string(),
  /** The web app draws this as the QR code. */
  uri: z.string(),
});

export const signedInSchema = z.object({ status: z.literal('signed_in') });
export const acceptedSchema = z.object({ status: z.literal('accepted') });
export const passwordChangedSchema = z.object({ status: z.literal('password_changed') });

export type LoginResult = z.infer<typeof loginResultSchema>;
