import { describe, expect, it } from 'vitest';
import { applyDiscounts, reductionOf } from './discounts.js';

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
