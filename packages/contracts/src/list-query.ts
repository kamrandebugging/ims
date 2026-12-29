import { z } from 'zod';

/** What every list address accepts: cursor pagination, at most 100 rows. See the API design. */
export const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).max(200).optional(),
});

export type ListQuery = z.infer<typeof listQuerySchema>;
