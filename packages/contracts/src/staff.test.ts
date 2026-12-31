import { describe, expect, it } from 'vitest';
import { inviteStaffSchema, staffBranchesSchema } from './index.js';

const NORTH = '019b0000-0000-7000-8000-000000000001';
const SOUTH = '019b0000-0000-7000-8000-000000000002';

describe('the branches of a staff member', () => {
  it.each([
    { allBranches: true, branchIds: [] },
    { allBranches: false, branchIds: [NORTH] },
    { allBranches: false, branchIds: [NORTH, SOUTH] },
  ])('can be $branchIds.length with all = $allBranches', (branches) => {
    expect(staffBranchesSchema.safeParse(branches).success).toBe(true);
  });

  it.each([
    ['all and some', { allBranches: true, branchIds: [NORTH] }],
    ['none', { allBranches: false, branchIds: [] }],
    ['the same twice', { allBranches: false, branchIds: [NORTH, NORTH] }],
  ])('cannot be %s', (_what, branches) => {
    const { error } = staffBranchesSchema.safeParse(branches);
    expect(error?.issues[0]?.path).toEqual(['branchIds']);
  });
});

describe('an invitation', () => {
  const invitation = (contact: string) => ({
    name: 'New Person',
    contact,
    roleId: NORTH,
    allBranches: true,
    branchIds: [],
  });

  it.each(['+920012345678', 'person@example.com'])('goes to %s', (contact) => {
    expect(inviteStaffSchema.safeParse(invitation(contact)).success).toBe(true);
  });

  it.each(['person@', 'person', '12', ''])('cannot go to "%s"', (contact) => {
    const { error } = inviteStaffSchema.safeParse(invitation(contact));
    expect(error?.issues[0]?.path).toEqual(['contact']);
  });
});
