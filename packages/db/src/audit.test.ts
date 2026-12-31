import { describe, expect, it, vi } from 'vitest';
import { recordAudit } from './audit.js';
import type { Prisma } from './generated/prisma/client.js';

const entry = {
  tenantId: '0190b0f4-7c3a-7e51-9a1f-2b3c4d5e6f71',
  actor: { type: 'user' as const, userId: '0190b0f4-7c3a-7e51-9a1f-2b3c4d5e6f72' },
  action: 'invoice.update',
  recordType: 'invoice',
  recordId: '0190b0f4-7c3a-7e51-9a1f-2b3c4d5e6f73',
};

const transaction = () => {
  const create = vi.fn().mockResolvedValue({ id: 'saved' });
  const tx = { auditLog: { create } } as unknown as Prisma.TransactionClient;
  const written = () => (create.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
  return { tx, create, written };
};

describe('writing an audit entry', () => {
  it('keeps only the fields that changed, with who and why', async () => {
    const { tx, written } = transaction();
    const due = new Date('2026-12-01T00:00:00.000Z');

    await expect(
      recordAudit(tx, {
        ...entry,
        before: { amount: 250_000n, status: 'open', due, updatedAt: new Date(1) },
        after: { amount: 200_000n, status: 'open', due, updatedAt: new Date(2) },
        reason: '  Sibling discount ',
        requestId: 'r1',
      }),
    ).resolves.toBe('saved');
    expect(written()).toEqual({
      tenantId: entry.tenantId,
      actorType: 'user',
      actorUserId: entry.actor.userId,
      action: 'invoice.update',
      recordType: 'invoice',
      recordId: entry.recordId,
      oldValue: { amount: '250000' },
      newValue: { amount: '200000' },
      reason: 'Sibling discount',
      requestId: 'r1',
    });
  });

  it('keeps the whole record when it is new or removed', async () => {
    const { tx, written } = transaction();

    await recordAudit(tx, { ...entry, actor: { type: 'worker' }, after: { status: 'open' } });

    expect(written()).toMatchObject({
      actorType: 'worker',
      actorUserId: null,
      oldValue: undefined,
      newValue: { status: 'open' },
    });
  });

  it('writes an action that changes no record', async () => {
    const { tx, create } = transaction();

    await recordAudit(tx, { ...entry, action: 'support.view', recordType: 'institute' });

    expect(create).toHaveBeenCalledOnce();
  });

  it('writes nothing when nothing changed', async () => {
    const { tx, create } = transaction();
    const same = { status: 'open', items: [{ amount: 1 }] };

    await expect(
      recordAudit(tx, { ...entry, before: same, after: { ...same } }),
    ).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ['support without a reason', { actor: { ...entry.actor, type: 'support' as const } }],
    ['a person without an id', { actor: { type: 'user' as const, userId: '' } }],
    ['an action without a resource', { action: 'update' }],
    ['no institute', { tenantId: '' }],
  ])('refuses %s', async (_, wrong) => {
    const { tx, create } = transaction();

    await expect(recordAudit(tx, { ...entry, ...wrong })).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });
});
