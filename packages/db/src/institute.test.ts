import { describe, expect, it, vi } from 'vitest';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';
import { lockInstitute, withInstitute } from './institute.js';

const tenantId = '0190b0f4-7c3a-7e51-9a1f-2b3c4d5e6f71';

const client = () => {
  const tx = { $queryRaw: vi.fn().mockResolvedValue([]) };
  const transaction = vi.fn((work: (client: typeof tx) => unknown) => work(tx));
  return { tx, transaction, db: { $transaction: transaction } as unknown as PrismaClient };
};

describe('working as an institute', () => {
  it('sets the institute in the transaction before the work', async () => {
    const { db, tx } = client();
    const work = vi.fn((given: Prisma.TransactionClient) => {
      expect(tx.$queryRaw).toHaveBeenCalledOnce();
      return Promise.resolve(given);
    });

    await expect(withInstitute(db, tenantId, work)).resolves.toBe(tx);
    expect(tx.$queryRaw.mock.calls[0]).toContain(tenantId);
  });

  it('locks only its own institute', async () => {
    const { tx } = client();
    await lockInstitute(tx as unknown as Prisma.TransactionClient, tenantId);
    expect(tx.$queryRaw.mock.calls[0]).toContain(tenantId);
  });

  it.each(['', 'all', "' OR 1=1"])('refuses %j as an institute', async (wrong) => {
    const { db, transaction } = client();

    await expect(withInstitute(db, wrong, vi.fn())).rejects.toThrow();
    expect(transaction).not.toHaveBeenCalled();
  });
});
