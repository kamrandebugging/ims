import { Inject, Injectable } from '@nestjs/common';
import {
  type Staff,
  STAFF_ROLES,
  type StaffBranches,
  type StaffList,
  type StaffListQuery,
  type StaffRole,
} from '@ims/contracts';
import {
  lockInstitute,
  type MembershipStatus,
  type Prisma,
  PrismaClient,
  recordAudit,
  withInstitute,
} from '@ims/db';
import { LogContext } from '@ims/server';
import { assertCanManage, branchScope } from '../access/branch-scope.js';
import { notPermitted } from '../access/errors.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { lastOwner } from './errors.js';
import { checkBranches, invited, OPEN, roleToGive, shownStaff } from './staff-rules.js';

type Transaction = Prisma.TransactionClient;
type Member = Prisma.MembershipGetPayload<{ include: { branches: true } }>;

/** People who joined. Their access is read on every request, so a change applies at once. */
@Injectable()
export class StaffService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  /** Staff and open invitations in one list, in the order in which they were added. */
  async list(
    { tenantId }: Principal,
    access: RequestAccess,
    { limit, cursor, role, status, branch_id: branchId }: StaffListQuery,
  ): Promise<StaffList> {
    return withInstitute(this.db, tenantId, async (tx) => {
      // Not found for a branch outside the access.
      await branchScope(tx, access, branchId);
      const own = { branchId: { in: [...access.branchIds] } };
      const roles = STAFF_ROLES.filter((r) => access.allBranches || r !== 'owner');
      const where = {
        tenantId,
        role: { in: roles.filter((r) => !role || r === role) },
        ...(cursor && { id: { gt: cursor } }),
        AND: [
          // The same people that this person may manage.
          access.allBranches ? {} : { allBranches: false, branches: { some: own, every: own } },
          branchId ? { OR: [{ allBranches: true }, { branches: { some: { branchId } } }] } : {},
        ],
      };
      const page = {
        orderBy: { id: 'asc' as const },
        take: limit + 1,
        include: { branches: true },
      };
      const joined = status === 'removed' ? 'disabled' : 'active';
      const members =
        status === 'invited'
          ? []
          : await tx.membership.findMany({ where: { ...where, status: joined }, ...page });
      const invitations =
        status && status !== 'invited'
          ? []
          : await tx.staffInvitation.findMany({ where: { ...where, ...OPEN }, ...page });

      // Ids of version 7 are in the order of creation in both tables.
      const found = [...(await withPeople(tx, members)), ...invitations.map(invited)].sort(
        (a, b) => (a.id < b.id ? -1 : 1),
      );
      const data = await shownStaff(tx, tenantId, found.slice(0, limit));
      const hasMore = found.length > limit;
      return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
    });
  }

  /** A removed person can still be opened: earlier work points to them. */
  get({ tenantId }: Principal, access: RequestAccess, id: string): Promise<Staff> {
    return withInstitute(this.db, tenantId, async (tx) => {
      const include = { branches: true };
      const invitation = await tx.staffInvitation.findFirst({
        where: { tenantId, id, ...OPEN },
        include,
      });
      if (!invitation) {
        return this.shown(tx, await this.find(tx, tenantId, access, id, ['active', 'disabled']));
      }
      const branchIds = invitation.branches.map(({ branchId }) => branchId);
      assertCanManage(access, { allBranches: invitation.allBranches, branchIds });
      return (await shownStaff(tx, tenantId, [invited(invitation)]))[0]!;
    });
  }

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

  /**
   * Ends the access and keeps the person: attendance, receipts and the audit log still show
   * the name. Other institutes of the person are not affected.
   */
  async remove(principal: Principal, access: RequestAccess, id: string): Promise<void> {
    await this.change(principal, access, id, 'staff.remove', async (tx, member) => {
      await assertNotLastOwner(tx, member);
      await tx.authSession.updateMany({
        where: { userId: member.userId, currentTenantId: member.tenantId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return { status: 'disabled' };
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
