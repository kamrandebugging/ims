import { describe, expect, it, vi } from 'vitest';
import { admitStudent } from './admit-student.js';
import type { Prisma } from './generated/prisma/client.js';

const student = { branchId: 'b', name: 'Child', dateOfBirth: new Date('2015-01-01') };
const consented = new Date('2027-01-01');
const guardian = {
  name: 'Parent',
  phone: '+920000000000',
  email: null,
  relation: 'father',
  whatsappConsentedAt: consented,
};

function setUp(known: { id: string } | null) {
  const update = vi.fn();
  const link = vi.fn();
  const tx = {
    student: { create: () => Promise.resolve({ id: 's' }) },
    guardian: {
      findFirst: () => Promise.resolve(known),
      create: () => Promise.resolve({ id: 'new' }),
      update,
    },
    studentGuardian: { create: link },
  };
  return { update, link, tx: tx as unknown as Prisma.TransactionClient };
}

describe('a new student', () => {
  it('gets a new guardian', async () => {
    const { tx, link } = setUp(null);
    expect(await admitStudent(tx, 't', 'A-0001', student, guardian)).toMatchObject({
      guardianId: 'new',
    });
    expect(link).toHaveBeenCalledWith({
      data: expect.objectContaining({ guardianId: 'new', relation: 'father' }) as unknown,
    });
  });

  it('gets the guardian who is known, whose newest yes for WhatsApp counts', async () => {
    const { tx, update } = setUp({ id: 'known' });
    const admit = (whatsappConsentedAt: Date | null) =>
      admitStudent(tx, 't', 'A-0001', student, { ...guardian, whatsappConsentedAt });
    expect((await admit(null)).guardianId).toBe('known');
    expect(update).not.toHaveBeenCalled();
    await admit(consented);
    expect(update).toHaveBeenCalledOnce();
  });
});
