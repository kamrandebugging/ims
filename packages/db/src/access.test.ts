import { describe, expect, it, vi } from 'vitest';
import { findAccess } from './access.js';
import type { PrismaClient } from './generated/prisma/client.js';

const tenantId = '0199a000-0000-7000-8000-000000000001';
const userId = '0199a000-0000-7000-8000-000000000002';

function fakeDb(membership: object | null) {
  const tx = {
    $queryRaw: vi.fn(),
    tenant: { findUniqueOrThrow: vi.fn().mockResolvedValue({ type: 'academy', plan: 'trial' }) },
    tenantFeature: { findMany: vi.fn().mockResolvedValue([{ feature: 'fees' }]) },
    membership: { findFirst: vi.fn().mockResolvedValue(membership) },
    role: {
      findFirst: vi.fn().mockResolvedValue({ permissions: [{ permission: 'x.y', scope: 'all' }] }),
    },
  };
  const db = { $transaction: (work: (given: typeof tx) => unknown) => work(tx) };
  return { db: db as unknown as PrismaClient, tx };
}

const member = { role: 'admin', roleId: null, allBranches: false, branches: [{ branchId: 'b' }] };

describe('findAccess', () => {
  it('is nothing for someone who is not an active member', async () => {
    expect(await findAccess(fakeDb(null).db, userId, tenantId)).toBeNull();
  });

  it('reads the built-in role of the kind, and the branches', async () => {
    const { db, tx } = fakeDb(member);

    expect(await findAccess(db, userId, tenantId)).toEqual({
      role: 'admin',
      permissions: [{ permission: 'x.y', scope: 'all' }],
      allBranches: false,
      branchIds: ['b'],
      institute: { type: 'academy', features: ['fees'] },
    });
    expect(tx.role.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId, base: 'admin', isSystem: true } }),
    );
  });

  it('reads the role the institute gave, and every branch for an owner', async () => {
    const { db, tx } = fakeDb({ ...member, role: 'owner', roleId: 'r' });

    expect(await findAccess(db, userId, tenantId)).toMatchObject({ allBranches: true });
    expect(tx.role.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId, id: 'r' } }),
    );
  });
});
