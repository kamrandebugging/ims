import { z } from 'zod';

/** What every service answers on its health address. */
export const healthSchema = z.object({
  status: z.literal('ok'),
  service: z.enum(['web', 'api', 'worker']),
});

export type Health = z.infer<typeof healthSchema>;
