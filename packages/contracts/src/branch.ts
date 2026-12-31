import { z } from 'zod';
import { phoneSchema } from './auth.js';
import { listQuerySchema } from './list-query.js';

/** Shapes of the branch endpoints. */

/** A branch with records is made inactive, never deleted, so its history stays. */
export const BRANCH_STATUSES = ['active', 'inactive'] as const;

const fields = {
  name: z.string().trim().min(2).max(100),
  city: z.string().trim().min(2).max(100).nullable(),
  address: z.string().trim().min(3).max(300).nullable(),
  phone: phoneSchema.nullable(),
};

export const createBranchSchema = z.strictObject({
  name: fields.name,
  city: fields.city.optional(),
  address: fields.address.optional(),
  phone: fields.phone.optional(),
});

/** Only the fields that are sent change. Null empties a field. */
export const updateBranchSchema = z
  .strictObject({ ...fields, status: z.enum(BRANCH_STATUSES) })
  .partial()
  .refine((change) => Object.keys(change).length > 0, { message: 'Send at least one field.' });

export const branchSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  city: z.string().nullable(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  status: z.enum(BRANCH_STATUSES),
});

export const branchListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  status: z.enum(BRANCH_STATUSES).optional(),
});

export const branchListSchema = z.object({
  data: z.array(branchSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

export type Branch = z.infer<typeof branchSchema>;
export type BranchList = z.infer<typeof branchListSchema>;
export type BranchListQuery = z.infer<typeof branchListQuerySchema>;
export type CreateBranch = z.infer<typeof createBranchSchema>;
export type UpdateBranch = z.infer<typeof updateBranchSchema>;
