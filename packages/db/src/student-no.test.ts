import { expect, it } from 'vitest';
import type { Prisma } from './generated/prisma/client.js';
import { nextStudentNo } from './student-no.js';

it.each([
  [1, 'A-0001'],
  [9999, 'A-9999'],
  [10000, 'A-10000'],
])('writes the number %i as %s', async (lastStudentNo, expected) => {
  const update = () => Promise.resolve({ studentNoPrefix: 'A', lastStudentNo });
  const tx = { tenantSettings: { update } } as unknown as Prisma.TransactionClient;
  expect(await nextStudentNo(tx, 'id')).toBe(expected);
});
