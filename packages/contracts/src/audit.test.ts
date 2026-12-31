import { describe, expect, it } from 'vitest';
import { auditEntrySchema } from './audit.js';

const id = '01900000-0000-7000-8000-000000000001';
const entry = {
  tenantId: id,
  actor: { type: 'user', userId: id },
  action: 'branch.update',
  recordType: 'branch',
  recordId: id,
};

describe('an audit entry', () => {
  it.each([{ type: 'user', userId: id }, { type: 'worker' }])(
    'can be written by $type without a reason',
    (actor) => {
      expect(auditEntrySchema.safeParse({ ...entry, actor }).success).toBe(true);
    },
  );

  it('needs a reason from our support team', () => {
    const support = { ...entry, actor: { type: 'support', userId: id } };

    expect(auditEntrySchema.safeParse(support).success).toBe(false);
    expect(auditEntrySchema.safeParse({ ...support, reason: '   ' }).success).toBe(false);
    expect(
      auditEntrySchema.safeParse({ ...support, reason: ' Asked by phone ' }).data?.reason,
    ).toBe('Asked by phone');
  });

  it.each([
    { actor: { type: 'user' } },
    { action: 'update' },
    { action: 'Branch.Update' },
    { recordId: '7' },
    { recordType: '' },
  ])('is refused with %o', (change) => {
    expect(auditEntrySchema.safeParse({ ...entry, ...change }).success).toBe(false);
  });
});
