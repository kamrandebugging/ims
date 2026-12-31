import { expect, it } from 'vitest';
import { similarNames } from './names.js';

it.each([
  ['Ayesha Test', 'ayesha  test'],
  ['Ayesha Khan', 'Aisha Khan'],
  ['Muhammad Ali Raza', 'Ali Raza'],
  ['M. Ali Raza', 'Mohammed Ali Raza'],
  ['Khan Bilal', 'Bilal Khan'],
  ['Hussain Ahmed', 'Hussain Ahmad'],
  ['Zainab', 'Zainab Fatima'],
  ['Muhammad', 'Mohammad'],
  ['محمد علی', 'محمد  علی'],
])('sees that %s may be %s', (one, two) => {
  expect(similarNames(one, two)).toBe(true);
  expect(similarNames(two, one)).toBe(true);
});

it.each([
  ['Ali Khan', 'Sara Khan'],
  ['Ali', 'Ari'],
  ['Muhammad Ali', 'Muhammad Bilal'],
  ['Hina Baig', 'Omar Farooq'],
  ['...', 'Ali'],
])('sees that %s is not %s', (one, two) => {
  expect(similarNames(one, two)).toBe(false);
  expect(similarNames(two, one)).toBe(false);
});
