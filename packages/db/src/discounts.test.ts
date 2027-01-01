import { describe, expect, it } from 'vitest';
import { applyDiscounts, moveDiscounts, reductionOf } from './discounts.js';
import type { Prisma } from './generated/prisma/client.js';

const fixed = (id: string, amountPaisa: bigint) => ({ id, amountPaisa, percent: null });
const percent = (id: string, value: number) => ({ id, amountPaisa: null, percent: value });

describe('a discount', () => {
  it('is an amount or a percentage, rounded to the nearest paisa', () => {
    expect(reductionOf(fixed('1', 100n), 500n)).toBe(100n);
    expect(reductionOf(percent('1', 20), 500_000n)).toBe(100_000n);
    expect(reductionOf(percent('1', 33), 101n)).toBe(33n);
    expect(reductionOf(percent('1', 50), 101n)).toBe(51n);
    expect(reductionOf(percent('1', 100), 101n)).toBe(101n);
  });

  it('never takes more than the fee together with the others', () => {
    // The fee can be lower than on the day of the approval.
    const all = [fixed('2', 80n), percent('1', 50), fixed('3', 10n)];
    expect(applyDiscounts(100n, all)).toEqual([
      { id: '1', amountPaisa: 50n },
      { id: '2', amountPaisa: 50n },
      { id: '3', amountPaisa: 0n },
    ]);
    expect(applyDiscounts(100n, [])).toEqual([]);
  });
});

it('a transfer gives the discounts to the new enrolment, and closes an open request', async () => {
  const day = (text: string) => new Date(text);
  const one = { kind: 'percent', percent: 20, requestedBy: 'u1', endsOn: day('2027-03-31') };
  const found = [
    { ...one, id: 'a', status: 'approved', decidedBy: 'u2', startsOn: day('2026-04-01') },
    { ...one, id: 'b', status: 'pending', decidedBy: null, startsOn: day('2027-02-01') },
  ];
  const made: Record<string, unknown>[] = [];
  const closed: unknown[] = [];
  const tx = {
    discount: {
      findMany: () => Promise.resolve(found),
      create: ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: `new-${made.push(data)}` }),
      updateMany: (change: unknown) => Promise.resolve(closed.push(change)),
    },
  } as unknown as Prisma.TransactionClient;
  const to = { id: 'e2', branchId: 'b2' };
  const move = { from: 'e1', to, day: '2027-01-15', movedBy: 'u3' };
  expect(await moveDiscounts(tx, 't1', move)).toEqual(['new-1', 'new-2']);
  const moved = { enrollmentId: 'e2', branchId: 'b2', percent: 20, endsOn: one.endsOn };
  expect(made).toMatchObject([
    { ...moved, status: 'approved', decidedBy: 'u2', startsOn: day('2027-01-15') },
    { ...moved, status: 'pending', decidedBy: null, startsOn: day('2027-02-01') },
  ]);
  expect(closed).toMatchObject([
    { where: { id: 'b' }, data: { status: 'rejected', decidedBy: 'u3' } },
  ]);
});
