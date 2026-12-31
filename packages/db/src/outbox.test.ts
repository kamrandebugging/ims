import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from './generated/prisma/client.js';
import { addOutboxEvent } from './outbox.js';

const event = {
  queue: 'messages' as const,
  tenantId: '0190b0f4-7c3a-7e51-9a1f-2b3c4d5e6f71',
  type: 'student.absent',
  payload: { studentId: '1' },
};

const transaction = () => {
  const create = vi.fn().mockResolvedValue({ id: 'saved' });
  return { create, tx: { outboxEvent: { create } } as unknown as Prisma.TransactionClient };
};

describe('saving an event', () => {
  it('writes it with the transaction it is given and returns its id', async () => {
    const { tx, create } = transaction();

    await expect(addOutboxEvent(tx, { ...event, requestId: 'r1' })).resolves.toBe('saved');
    expect(create).toHaveBeenCalledWith({
      data: { ...event, requestId: 'r1' },
      select: { id: true },
    });
  });

  it.each([
    ['no institute', { ...event, tenantId: '' }],
    ['an unknown queue', { ...event, queue: 'other' as 'messages' }],
  ])('refuses an event with %s', async (_, wrong) => {
    const { tx, create } = transaction();

    await expect(addOutboxEvent(tx, wrong)).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });
});
