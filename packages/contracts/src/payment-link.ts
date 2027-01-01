import { z } from 'zod';

/** A private link that lets a family pay one invoice without a login. */
export const paymentLinkSchema = z.object({
  id: z.uuid(),
  /** Whoever has it can open the invoice, so send it only to the family. */
  url: z.url(),
  expiresAt: z.iso.datetime(),
});

export const paymentLinkCancelledSchema = z.object({ status: z.literal('cancelled') });

export type PaymentLink = z.infer<typeof paymentLinkSchema>;
