import { describe, expect, it } from 'vitest';
import { planClasses } from './class-sessions.js';
import type { Prisma } from './generated/prisma/client.js';

const morning = { startsAt: '09:00', endsAt: '10:00' };
const batch = { id: 'b', academicSessionId: 's', teacherId: 't' };
const times = [
  { batchId: 'b', weekday: 1, ...morning },
  { batchId: 'b', weekday: 7, ...morning },
];
const session = { id: 's', startDate: new Date('2027-01-01'), endDate: new Date('2027-01-11') };

function setUp(batches: object[], planned: object[] = []) {
  const made: { date: Date }[] = [];
  let removed: string[] = [];
  const tx = {
    batch: { findMany: () => Promise.resolve(batches) },
    batchTime: { findMany: () => Promise.resolve(times) },
    academicSession: { findMany: () => Promise.resolve([session]) },
    classSession: {
      findMany: () => Promise.resolve(planned),
      deleteMany: ({ where }: { where: { id: { in: string[] } } }) => {
        removed = where.id.in;
        return Promise.resolve();
      },
      createMany: ({ data }: { data: { date: Date }[] }) => {
        made.push(...data);
        return Promise.resolve({ count: data.length });
      },
    },
  };
  // A Friday.
  const plan = () =>
    planClasses(tx as unknown as Prisma.TransactionClient, 'tenant', '2027-01-01', 'b');
  return { made, removed: () => removed, plan };
}

describe('the classes of a batch', () => {
  it('are on its weekdays, inside the academic session', async () => {
    const { made, plan } = setUp([batch]);
    expect(await plan()).toBe(4);
    expect(made.map(({ date }) => date.toISOString().slice(0, 10))).toEqual([
      '2027-01-03',
      '2027-01-04',
      '2027-01-10',
      '2027-01-11',
    ]);
  });

  it('lose the ones that do not fit any more', async () => {
    const at = (id: string, day: string, endsAt = '10:00') => ({
      id,
      batchId: 'b',
      date: new Date(day),
      startsAt: '09:00',
      endsAt,
    });
    const planned = [
      at('fits', '2027-01-04'),
      at('day', '2027-01-05'),
      at('end', '2027-01-04', '11:00'),
    ];
    const { removed, plan } = setUp([batch], planned);
    await plan();
    expect(removed()).toEqual(['day', 'end']);

    const inactive = setUp([], planned);
    expect(await inactive.plan()).toBe(0);
    expect(inactive.removed()).toHaveLength(3);
  });
});
