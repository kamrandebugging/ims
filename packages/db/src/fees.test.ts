import { expect, it } from 'vitest';
import { choosePlan } from './fees.js';

const plan = (id: string, startsOn: string, batchId: string | null = null) => ({
  id,
  startsOn: new Date(startsOn),
  batchId,
});

it('takes the latest plan, and one of the batch before one of the course', () => {
  const old = plan('1', '2026-01-01');
  const now = plan('2', '2026-06-01');
  const batch = plan('3', '2026-02-01', 'b');
  expect(choosePlan([old, now])).toBe(now);
  expect(choosePlan([now, old])).toBe(now);
  expect(choosePlan([old, batch, now])).toBe(batch);
  expect(choosePlan([])).toBeNull();
});

it('takes the plan that was added last when two start on one day', () => {
  const [wrong, right] = [plan('1', '2026-06-01'), plan('2', '2026-06-01')];
  expect(choosePlan([wrong, right])).toBe(right);
  expect(choosePlan([right, wrong])).toBe(right);
});
