import { expect, it } from 'vitest';
import { addDays, dayOf, today } from './index.js';

it('starts a day at midnight in Pakistan, five hours before UTC', () => {
  expect(today(new Date('2027-01-31T18:59:59Z'))).toBe('2027-01-31');
  expect(today(new Date('2027-01-31T19:00:00Z'))).toBe('2027-02-01');
  expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
  expect(dayOf(new Date('2027-02-01'))).toBe('2027-02-01');
});
