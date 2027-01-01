import { z } from 'zod';

/**
 * A message to one person. It holds a phone number or address and often a code, so it
 * travels to the worker encrypted, never as plain job data.
 */
export const messageSchema = z.strictObject({
  to: z.union([z.strictObject({ phone: z.string() }), z.strictObject({ email: z.email() })]),
  /** An email address to use when the message cannot reach the phone. */
  fallback: z.email().optional(),
  template: z.enum([
    'login_code',
    'password_reset',
    'staff_invitation',
    'student_absent',
    'absence_corrected',
    'leave_requested',
    'leave_approved',
    'leave_rejected',
    'invoice_created',
    'money_difference',
  ]),
  values: z.record(z.string(), z.string()),
});

export type Message = z.infer<typeof messageSchema>;
