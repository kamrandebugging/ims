import { z } from 'zod';
import { passwordSchema, phoneSchema } from './auth.js';
import { listQuerySchema } from './list-query.js';
import { branchQuerySchema, ROLE_BASES } from './permissions.js';

/** Shapes of the staff endpoints: invitations, roles, branches and the list. */

/** The kinds of roles that staff have. Parents and students are not staff. */
export const STAFF_ROLES = ['owner', 'admin', 'teacher', 'accountant'] as const;

const access = {
  /** Every branch, also ones added later. An owner always has this. */
  allBranches: z.boolean(),
  /** Empty when allBranches is true. */
  branchIds: z.array(z.uuid()).max(100),
};
const oneWay = ({ allBranches, branchIds }: { allBranches: boolean; branchIds: string[] }) =>
  allBranches === (branchIds.length === 0) && new Set(branchIds).size === branchIds.length;
const ONE_WAY = { message: 'Choose all branches or list some, each once.', path: ['branchIds'] };

export const staffBranchesSchema = z.strictObject(access).refine(oneWay, ONE_WAY);

export const staffRoleSchema = z.strictObject({ roleId: z.uuid() });

export const inviteStaffSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(100),
    /**
     * One phone number or one email address. The link goes there, and opening it proves
     * that the person owns it. They log in with it later.
     */
    contact: z
      .string()
      .trim()
      .max(254)
      .refine(
        (text) => (text.includes('@') ? z.email() : phoneSchema).safeParse(text).success,
        'Enter a phone number or an email address.',
      ),
    /** From GET /roles. */
    roleId: z.uuid(),
    ...access,
  })
  .refine(oneWay, ONE_WAY);

export const STAFF_STATUSES = ['invited', 'active', 'removed'] as const;

export const staffSchema = z.object({
  /** While invited, the id of the invitation. Then the id of the staff member. */
  id: z.uuid(),
  status: z.enum(STAFF_STATUSES),
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  /** The kind of role. It decides how the person logs in. */
  role: z.enum(ROLE_BASES),
  roleId: z.uuid(),
  roleName: z.string(),
  allBranches: z.boolean(),
  branchIds: z.array(z.uuid()),
  /** When the link of an invitation stops working. After that it can be sent again. */
  invitationExpiresAt: z.iso.datetime().nullable(),
});

export const staffListQuerySchema = listQuerySchema.extend({
  cursor: z.uuid().optional(),
  role: z.enum(STAFF_ROLES).optional(),
  /** Without it: everybody except the removed ones. */
  status: z.enum(STAFF_STATUSES).optional(),
  ...branchQuerySchema.shape,
});

export const staffListSchema = z.object({
  data: z.array(staffSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

export const acceptInvitationSchema = z.strictObject({
  /** A new password, or the current one when the person already has an account. */
  password: passwordSchema,
});

export const invitationCancelledSchema = z.object({ status: z.literal('cancelled') });

export const staffRemovedSchema = z.object({ status: z.literal('removed') });

/** The person logs in next, with the second step of the role. */
export const invitationAcceptedSchema = z.object({
  status: z.literal('joined'),
  institute: z.object({ name: z.string() }),
});

export type StaffBranches = z.infer<typeof staffBranchesSchema>;
export type StaffRole = z.infer<typeof staffRoleSchema>;
export type InviteStaff = z.infer<typeof inviteStaffSchema>;
export type StaffStatus = (typeof STAFF_STATUSES)[number];
export type StaffListQuery = z.infer<typeof staffListQuerySchema>;
export type StaffList = z.infer<typeof staffListSchema>;
export type Staff = z.infer<typeof staffSchema>;
export type InvitationAccepted = z.infer<typeof invitationAcceptedSchema>;
