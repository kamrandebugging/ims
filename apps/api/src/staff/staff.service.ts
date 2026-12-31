import { Inject, Injectable } from '@nestjs/common';
import { type Staff, STAFF_ROLES, type StaffBranches, type StaffRole } from '@ims/contracts';
import {
  lockInstitute,
  type MembershipStatus,
  type Prisma,
  PrismaClient,
  recordAudit,
  withInstitute,
} from '@ims/db';
import { LogContext } from '@ims/server';
import { assertCanManage } from '../access/branch-scope.js';
import { notPermitted } from '../access/errors.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { lastOwner } from './errors.js';
import { checkBranches, roleToGive, shownStaff } from './staff-rules.js';

type Transaction = Prisma.TransactionClient;
type Member = Prisma.MembershipGetPayload<{ include: { branches: true } }>;

/** People who joined. Their access is read on every request, so a change applies at once. */
@Injectable()
export class StaffService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  setBranches(
    principal: Principal,
    access: RequestAccess,
    id: string,
    wanted: StaffBranches,
  ): Promise<Staff> {
    return this.change(principal, access, id, 'staff.branches_change', async (tx, { role }) => {
      await checkBranches(tx, principal.tenantId, access, role, wanted);
      return { allBranches: wanted.allBranches, branches: replaceWith(wanted.branchIds) };
    });
  }

  setRole(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { roleId }: StaffRole,
  ): Promise<Staff> {
    return this.change(principal, access, id, 'staff.role_change', async (tx, member) => {
      const given = await roleToGive(tx, principal.tenantId, access, roleId);
      if (given.role !== 'owner') {
        await assertNotLastOwner(tx, member);
        return given;
      }
      return { ...given, allBranches: true, branches: replaceWith([]) };
    });
  }

  private change(
    principal: Principal,
    access: RequestAccess,
    id: string,
    action: string,
    work: (tx: Transaction, member: Member) => Promise<Prisma.MembershipUncheckedUpdateInput>,
  ): Promise<Staff> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      // Two owners who change each other at the same moment must not both succeed.
      await lockInstitute(tx, tenantId);
      const before = await this.find(tx, tenantId, access, id, ['active']);
      if (before.role === 'owner' && access.role !== 'owner') throw notPermitted();
      const after = await tx.membership.update({
        where: { tenantId_id: { tenantId, id } },
        data: await work(tx, { ...before }),
        include: { branches: true },
      });
      await recordAudit(tx, {
        tenantId,
        actor: { type: 'user', userId: principal.userId },
        action,
        recordType: 'staff',
        recordId: id,
        before: recorded(before),
        after: recorded(after),
        requestId: this.logs.requestId(),
      });
      return this.shown(tx, after);
    });
  }

  /** Somebody this person may manage. Anybody else does not exist for them. */
  private async find(
    tx: Transaction,
    tenantId: string,
    access: RequestAccess,
    id: string,
    statuses: MembershipStatus[],
  ): Promise<Member> {
    const found = await tx.membership.findFirst({
      where: { tenantId, id, status: { in: statuses }, role: { in: [...STAFF_ROLES] } },
      include: { branches: true },
    });
    if (!found) throw notFound();
    assertCanManage(access, {
      allBranches: found.role === 'owner' || found.allBranches,
      branchIds: found.branches.map(({ branchId }) => branchId),
    });
    // A copy, so that a later change is compared with what it was.
    return { ...found };
  }

  private async shown(tx: Transaction, member: Member): Promise<Staff> {
    return (await shownStaff(tx, member.tenantId, await withPeople(tx, [member])))[0]!;
  }
}

/** Adds the name and contact of each person. */
async function withPeople(tx: Transaction, members: Member[]) {
  const people = await tx.user.findMany({ where: { id: { in: members.map((m) => m.userId) } } });
  return members.map((member) => {
    const { name, phone, email } = people.find(({ id }) => id === member.userId)!;
    const status = member.status === 'disabled' ? ('removed' as const) : ('active' as const);
    return { ...member, name, phone, email, status };
  });
}

async function assertNotLastOwner(tx: Transaction, { id, tenantId, role }: Member): Promise<void> {
  if (role !== 'owner') return;
  const owners = await tx.membership.findMany({ where: { tenantId, role, status: 'active' } });
  if (!owners.some((owner) => owner.id !== id)) throw lastOwner();
}

const replaceWith = (branchIds: string[]) => ({
  deleteMany: {},
  create: branchIds.map((branchId) => ({ branchId })),
});

const recorded = ({ role, roleId, status, allBranches, branches }: Member) => ({
  role,
  roleId,
  status,
  allBranches,
  branchIds: branches.map(({ branchId }) => branchId).sort(),
});
