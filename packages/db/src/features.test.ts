import { expect, it, vi } from 'vitest';
import { findFeatures, setFeature } from './features.js';
import type { Prisma } from './generated/prisma/client.js';

const tenantId = '0199a000-0000-7000-8000-000000000001';
const actor = { type: 'worker' } as const;

function fakeTx(row: { enabled: boolean } | null) {
  const tx = {
    tenant: { findUniqueOrThrow: vi.fn().mockResolvedValue({ type: 'school', plan: 'trial' }) },
    tenantFeature: {
      findMany: vi.fn().mockResolvedValue([{ feature: 'fees' }, { feature: 'left_over' }]),
      findFirst: vi.fn().mockResolvedValue(row),
      upsert: vi.fn(),
    },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'a' }) },
  };
  return { tx, client: tx as unknown as Prisma.TransactionClient };
}

it('reads the type, and the features that are on and known', async () => {
  expect(await findFeatures(fakeTx(null).client, tenantId)).toEqual({
    type: 'school',
    features: ['fees'],
  });
});

it('records a change with the old and new value', async () => {
  const { tx, client } = fakeTx({ enabled: true });
  await setFeature(client, { tenantId, actor, feature: 'fees', enabled: false });

  expect(tx.auditLog.create).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        action: 'institute.set_feature',
        oldValue: { fees: true },
        newValue: { fees: false },
      }) as object,
    }),
  );
});

it('records nothing when nothing changes, also for a feature without a row', async () => {
  const { tx, client } = fakeTx(null);
  await setFeature(client, { tenantId, actor, feature: 'fees', enabled: false });
  expect(tx.auditLog.create).not.toHaveBeenCalled();
});
