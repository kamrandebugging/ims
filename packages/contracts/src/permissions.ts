import { z } from 'zod';
import { listQuerySchema } from './list-query.js';

/** Roles and permissions. See the permission table in the login design. */

/** Every right the system knows, named resource.action. The database holds the same list. */
export const PERMISSIONS = [
  'institute.manage',
  'staff.manage',
  'student.manage',
  'student.view',
  'attendance.mark',
  'marks.enter',
  'schedule.manage',
  'schedule.view',
  'availability.manage',
  'availability.request',
  'fee.view',
  'cash.create',
  'discount.create',
  'discount.request',
  'refund.approve',
  'refund.request',
  'fine.manage',
  'profit.view',
  'share.view_own',
  'message.send',
  'message.send_fee',
  'audit.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** all: every record in the person's branches. own: their own batches, children or self. */
export const SCOPES = ['all', 'own'] as const;
export type Scope = (typeof SCOPES)[number];

export interface Grant {
  permission: Permission;
  scope: Scope;
}

export const ROLE_BASES = ['owner', 'admin', 'teacher', 'accountant', 'parent', 'student'] as const;
export type RoleBase = (typeof ROLE_BASES)[number];

/** A new role of an institute is for staff. Its base decides how the person logs in. */
export const CUSTOM_ROLE_BASES = ['admin', 'teacher', 'accountant'] as const;

const grants = (all: Permission[], own: Permission[] = []): Grant[] => [
  ...all.map((permission): Grant => ({ permission, scope: 'all' })),
  ...own.map((permission): Grant => ({ permission, scope: 'own' })),
];

const OFFICE: Permission[] = [
  'institute.manage',
  'staff.manage',
  'student.manage',
  'student.view',
  'attendance.mark',
  'marks.enter',
  'schedule.manage',
  'schedule.view',
  'availability.manage',
  'fee.view',
  'cash.create',
  'discount.create',
  'message.send',
  'audit.view',
];

/** The six roles every institute starts with. */
export const DEFAULT_ROLES: Record<RoleBase, { name: string; grants: Grant[] }> = {
  owner: {
    name: 'Owner',
    grants: grants([...OFFICE, 'refund.approve', 'fine.manage', 'profit.view'], ['share.view_own']),
  },
  admin: { name: 'Admin', grants: grants([...OFFICE, 'refund.request'], ['share.view_own']) },
  teacher: {
    name: 'Teacher',
    grants: grants(
      [],
      [
        'student.view',
        'attendance.mark',
        'marks.enter',
        'schedule.view',
        'availability.request',
        'share.view_own',
      ],
    ),
  },
  accountant: {
    name: 'Accountant',
    grants: grants(
      [
        'student.view',
        'fee.view',
        'cash.create',
        'discount.request',
        'refund.request',
        'profit.view',
        'message.send_fee',
      ],
      ['share.view_own'],
    ),
  },
  parent: { name: 'Parent', grants: grants([], ['student.view', 'schedule.view', 'fee.view']) },
  student: { name: 'Student', grants: grants([], ['student.view', 'schedule.view', 'fee.view']) },
};

/** Holding the first right also gives the second, smaller one. */
const INCLUDES: Partial<Record<string, Permission>> = {
  'availability.manage': 'availability.request',
  'discount.create': 'discount.request',
  'refund.approve': 'refund.request',
  'message.send': 'message.send_fee',
};

/** How far a person may use a right: every record, only their own, or not at all. */
export function findScope(
  held: readonly { permission: string; scope: string }[],
  permission: Permission,
): Scope | null {
  const found = held.filter(
    (grant) => grant.permission === permission || INCLUDES[grant.permission] === permission,
  );
  if (found.length === 0) return null;
  return found.some((grant) => grant.scope === 'all') ? 'all' : 'own';
}

/** Nobody can give a right they do not have, or give it for more records than they see. */
export function canGrant(
  held: readonly { permission: string; scope: string }[],
  wanted: Grant,
): boolean {
  const scope = findScope(held, wanted.permission);
  return scope === 'all' || scope === wanted.scope;
}

/**
 * The rights that can be limited to a person's own records. The others are all or nothing:
 * an endpoint that needs one of them does not look at the scope.
 */
export const OWN_SCOPE_PERMISSIONS: readonly Permission[] = [
  'student.view',
  'attendance.mark',
  'marks.enter',
  'schedule.view',
  'fee.view',
  'availability.request',
  'share.view_own',
];

export const grantSchema = z
  .strictObject({ permission: z.enum(PERMISSIONS), scope: z.enum(SCOPES) })
  .refine(
    ({ permission, scope }) => scope === 'all' || OWN_SCOPE_PERMISSIONS.includes(permission),
    {
      message: 'This right cannot be limited to own records.',
      path: ['scope'],
    },
  );

export const createRoleSchema = z.strictObject({
  name: z.string().trim().min(2).max(50),
  base: z.enum(CUSTOM_ROLE_BASES),
  permissions: z
    .array(grantSchema)
    .min(1)
    .max(PERMISSIONS.length)
    .refine((list) => new Set(list.map((grant) => grant.permission)).size === list.length, {
      message: 'List each permission once.',
    }),
});

export const roleSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  base: z.enum(ROLE_BASES),
  isSystem: z.boolean(),
  permissions: z.array(z.object({ permission: z.string(), scope: z.enum(SCOPES) })),
});

export const roleListQuerySchema = listQuerySchema.extend({ cursor: z.uuid().optional() });

export const roleListSchema = z.object({
  data: z.array(roleSchema),
  page: z.object({ nextCursor: z.string().nullable(), hasMore: z.boolean() }),
});

/** The optional branch of a staff list or report: ?branch_id= */
export const branchQuerySchema = z.object({ branch_id: z.uuid().optional() });

export type CreateRole = z.infer<typeof createRoleSchema>;
export type Role = z.infer<typeof roleSchema>;
export type RoleListQuery = z.infer<typeof roleListQuerySchema>;
export type RoleList = z.infer<typeof roleListSchema>;
