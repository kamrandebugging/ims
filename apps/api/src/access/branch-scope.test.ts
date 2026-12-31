import type { Prisma } from '@ims/db';
import { describe, expect, it } from 'vitest';
import {
  assertCanGiveBranches,
  assertCanManage,
  assertInBranch,
  branchScope,
} from './branch-scope.js';

const A = 'branch-a';
const B = 'branch-b';
const every = { allBranches: true, branchIds: [] };
const onlyA = { allBranches: false, branchIds: [A] };

/** An institute with the branches A and B. */
const tx = {
  branch: {
    findFirst: ({ where }: { where: { id: string } }) =>
      Promise.resolve([A, B].includes(where.id) ? { id: where.id } : null),
  },
} as unknown as Prisma.TransactionClient;

const refused = (work: () => unknown, code: string) =>
  expect(work).toThrow(expect.objectContaining({ code }) as Error);

describe('the branch filter', () => {
  it('limits nothing for someone with all branches, and limits others to theirs', async () => {
    expect(await branchScope(tx, every)).toBeUndefined();
    expect(await branchScope(tx, onlyA)).toEqual({ in: [A] });
    // No branch means no rows, never every row.
    expect(await branchScope(tx, { allBranches: false, branchIds: [] })).toEqual({ in: [] });
  });

  it('narrows to the asked branch', async () => {
    expect(await branchScope(tx, every, B)).toEqual({ in: [B] });
    expect(await branchScope(tx, onlyA, A)).toEqual({ in: [A] });
  });

  it.each([
    ['another branch', onlyA, B],
    ['a branch of another institute', every, 'elsewhere'],
  ])('does not find %s', async (_, access, asked) => {
    await expect(branchScope(tx, access, asked)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('hides a record of another branch behind a direct link', () => {
    expect(assertInBranch(onlyA, { branchId: A })).toEqual({ branchId: A });
    refused(() => assertInBranch(onlyA, { branchId: B }), 'NOT_FOUND');
    refused(() => assertInBranch(every, null), 'NOT_FOUND');
  });

  it('lets nobody give wider access than their own', () => {
    expect(() => assertCanGiveBranches(every, every)).not.toThrow();
    expect(() => assertCanGiveBranches(onlyA, onlyA)).not.toThrow();
    refused(() => assertCanGiveBranches(onlyA, every), 'CANNOT_GRANT');
    refused(
      () => assertCanGiveBranches(onlyA, { allBranches: false, branchIds: [A, B] }),
      'CANNOT_GRANT',
    );
  });

  it('lets a limited manager reach only the staff inside their branches', () => {
    expect(() => assertCanManage(onlyA, onlyA)).not.toThrow();
    expect(() => assertCanManage(every, every)).not.toThrow();
    for (const staff of [
      every,
      { allBranches: false, branchIds: [A, B] },
      { allBranches: false, branchIds: [] },
    ]) {
      refused(() => assertCanManage(onlyA, staff), 'NOT_FOUND');
    }
  });
});
