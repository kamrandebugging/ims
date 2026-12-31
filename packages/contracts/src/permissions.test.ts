import { describe, expect, it } from 'vitest';
import { canGrant, createRoleSchema, DEFAULT_ROLES, findScope, grantSchema } from './index.js';

describe('findScope', () => {
  it('is the widest scope held, or nothing', () => {
    const held = [{ permission: 'fee.view', scope: 'own' }];

    expect(findScope(held, 'fee.view')).toBe('own');
    expect(findScope(held, 'cash.create')).toBeNull();
    expect(findScope([...held, { permission: 'fee.view', scope: 'all' }], 'fee.view')).toBe('all');
  });

  it('counts the smaller right that a bigger one includes, never the other way', () => {
    const approve = [{ permission: 'refund.approve', scope: 'all' }];
    const request = [{ permission: 'refund.request', scope: 'all' }];

    expect(findScope(approve, 'refund.request')).toBe('all');
    expect(findScope(request, 'refund.approve')).toBeNull();
  });
});

describe('canGrant', () => {
  it('never widens', () => {
    const teacher = DEFAULT_ROLES.teacher.grants;

    expect(canGrant(teacher, { permission: 'student.view', scope: 'own' })).toBe(true);
    expect(canGrant(teacher, { permission: 'student.view', scope: 'all' })).toBe(false);
    expect(canGrant(teacher, { permission: 'staff.manage', scope: 'own' })).toBe(false);
  });
});

describe('the built-in roles', () => {
  it.each(Object.values(DEFAULT_ROLES))('$name has only scopes that mean something', (role) => {
    for (const grant of role.grants) expect(grantSchema.safeParse(grant).success).toBe(true);
  });

  it('cannot limit a right to own records when nothing would apply the limit', () => {
    expect(grantSchema.safeParse({ permission: 'staff.manage', scope: 'own' }).success).toBe(false);
  });
});

describe('a new role', () => {
  it('needs a name and at least one right, each once', () => {
    const grant = { permission: 'fee.view', scope: 'all' };
    const role = { name: ' Front desk ', base: 'admin', permissions: [grant] };

    expect(createRoleSchema.parse(role).name).toBe('Front desk');
    expect(createRoleSchema.safeParse({ ...role, permissions: [grant, grant] }).success).toBe(
      false,
    );
    expect(createRoleSchema.safeParse({ ...role, base: 'owner' }).success).toBe(false);
  });
});
