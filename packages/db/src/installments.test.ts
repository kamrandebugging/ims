import { expect, it } from 'vitest';
import { splitEvenly } from './installments.js';

it('splits an amount without losing a paisa', () => {
  expect(splitEvenly(1_000_000n, 3)).toEqual([333_334n, 333_333n, 333_333n]);
  expect(splitEvenly(900n, 3)).toEqual([300n, 300n, 300n]);
  for (const total of [1n, 7n, 99_999n, 1_000_000n, 999_999_999n]) {
    for (let parts = 1; parts <= 24; parts += 1) {
      const all = splitEvenly(total, parts);
      expect(all.reduce((sum, one) => sum + one, 0n)).toBe(total);
      expect(all[0]! - all.at(-1)!).toBeLessThanOrEqual(1n);
    }
  }
});
