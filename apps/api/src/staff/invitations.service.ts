import { Inject, Injectable } from '@nestjs/common';
import type { InvitationAccepted, InviteStaff, Staff } from '@ims/contracts';
import {
  findInvitingInstitute,
  lockInstitute,
  type Prisma,
  PrismaClient,
  recordAudit,
  withInstitute,
} from '@ims/db';
import { LogContext, randomToken, sha256 } from '@ims/server';
import { assertCanManage } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import { readIdentifier } from '../auth/identifier.js';
import { Keys } from '../auth/keys.js';
import { queueMessage } from '../auth/login-codes.js';
import { checkPassword, hashPassword, requireGoodPassword } from '../auth/password.js';
import { LIMITS, RateLimiter } from '../auth/rate-limiter.js';
import { contactOf } from '../auth/staff.js';
import { ENV, type Env } from '../env.js';
import { accountExists } from '../institute/errors.js';
import { storedPhone } from '../institute/phone.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { alreadyMember, invalidInvitation, invitationExists } from './errors.js';
import { checkBranches, roleToGive, shownStaff } from './staff-rules.js';

export const INVITATION_HOURS = 72;

type Invitation = Prisma.StaffInvitationGetPayload<{ include: { branches: true } }>;

const OPEN = { acceptedAt: null, cancelledAt: null };
const validUntil = () => new Date(Date.now() + INVITATION_HOURS * 3_600_000);

@Injectable()
export class InvitationsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Keys) private readonly keys: Keys,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  async invite(principal: Principal, access: RequestAccess, input: InviteStaff): Promise<Staff> {
    const { tenantId, userId } = principal;
    const { name, contact, roleId, allBranches, branchIds } = input;
    const who = readIdentifier(contact);
    if ('phone' in who) who.phone = storedPhone(contact);

    return withInstitute(this.db, tenantId, async (tx) => {
      // So that the same person is not invited twice at the same moment.
      await lockInstitute(tx, tenantId);
      const role = await roleToGive(tx, tenantId, access, roleId);
      await checkBranches(tx, tenantId, access, role.role, { allBranches, branchIds });

      const user = await tx.user.findUnique({ where: who });
      const member =
        user && (await tx.membership.findFirst({ where: { tenantId, userId: user.id } }));
      if (member && member.status !== 'disabled') throw alreadyMember();
      if (await tx.staffInvitation.findFirst({ where: { tenantId, ...who, ...OPEN } })) {
        throw invitationExists();
      }
      await this.countMessage(tenantId, Object.values(who)[0]!);
      const token = randomToken();
      const invitation = await tx.staffInvitation.create({
        data: {
          tenantId,
          name,
          ...who,
          ...role,
          allBranches,
          tokenHash: sha256(token),
          expiresAt: validUntil(),
          invitedBy: userId,
          branches: { create: branchIds.map((branchId) => ({ branchId })) },
        },
        include: { branches: true },
      });
      await this.send(tx, invitation, token);
      await this.audit(tx, userId, 'staff.invite', invitation);
      return this.shown(tx, invitation);
    });
  }

  /** Makes a new link. The earlier one stops working. */
  async sendAgain(principal: Principal, access: RequestAccess, id: string): Promise<Staff> {
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const found = await this.find(tx, principal.tenantId, access, id);
      await this.countMessage(found.tenantId, (found.phone ?? found.email)!);
      const token = randomToken();
      const change = { tokenHash: sha256(token), expiresAt: validUntil() };
      await this.changeOpen(tx, found, change);
      const invitation = { ...found, ...change };
      await this.send(tx, invitation, token);
      await this.audit(tx, principal.userId, 'staff.invite_again', invitation);
      return this.shown(tx, invitation);
    });
  }

  async cancel(principal: Principal, access: RequestAccess, id: string): Promise<void> {
    await withInstitute(this.db, principal.tenantId, async (tx) => {
      const found = await this.find(tx, principal.tenantId, access, id);
      await this.changeOpen(tx, found, { cancelledAt: new Date() });
      await this.audit(tx, principal.userId, 'staff.invite_cancel', found);
    });
  }

  /** The person joins. They have shown that the phone number or email address is theirs. */
  async accept(token: string, password: string, address: string): Promise<InvitationAccepted> {
    await this.limiter.attempt(LIMITS.acceptAddress, address);
    const tokenHash = sha256(token);
    const tenantId = await findInvitingInstitute(this.db, tokenHash);
    if (!tenantId) throw invalidInvitation();
    const invitation = await withInstitute(this.db, tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      if (tenant.status !== 'active') throw invalidInvitation();
      const found = await tx.staffInvitation.findFirst({
        where: { tokenHash, ...OPEN, expiresAt: { gt: new Date() } },
        include: { branches: true },
      });
      return found && { ...found, institute: { name: tenant.name } };
    });
    if (!invitation) throw invalidInvitation();
    await this.limiter.attempt(LIMITS.acceptLink, tokenHash);

    const { phone, email } = invitation;
    const known = await this.db.user.findUnique({ where: phone ? { phone } : { email: email! } });
    if (known?.passwordHash) {
      // The link alone never opens or changes an account that has a password.
      if (!(await checkPassword(known.passwordHash, password))) throw accountExists();
    } else {
      requireGoodPassword(password);
    }
    const passwordHash = known?.passwordHash ?? (await hashPassword(password));

    try {
      await withInstitute(this.db, tenantId, async (tx) => {
        const used = { acceptedAt: new Date() };
        // The same hash: a link that was replaced in this moment does not count.
        await this.changeOpen(tx, invitation, used, { tokenHash, expiresAt: { gt: new Date() } });
        const userId = known
          ? known.id
          : (await tx.user.create({ data: { name: invitation.name, phone, email, passwordHash } }))
              .id;
        if (known && !known.passwordHash) {
          // A parent or student so far, who logged in with a code only.
          await tx.user.update({ where: { id: userId }, data: { passwordHash } });
        }
        await this.join(tx, invitation, userId);
        await this.audit(tx, userId, 'staff.join', invitation);
      });
    } catch (error) {
      // Two links for a new person, opened at the same moment: the account exists now.
      if ((error as { code?: string }).code === 'P2002') throw accountExists();
      throw error;
    }
    return { status: 'joined', institute: invitation.institute };
  }

  /** Somebody who was removed earlier gets the old membership back, with its history. */
  private async join(tx: Prisma.TransactionClient, invitation: Invitation, userId: string) {
    const { tenantId, role, roleId, allBranches } = invitation;
    const earlier = await tx.membership.findFirst({ where: { tenantId, userId } });
    if (earlier && earlier.status !== 'disabled') throw alreadyMember();
    const branches = invitation.branches.map(({ branchId }) => ({ branchId }));
    const access = { role, roleId, allBranches, status: 'active' as const };
    if (earlier) {
      await tx.membership.update({
        where: { tenantId_id: { tenantId, id: earlier.id } },
        data: { ...access, branches: { deleteMany: {}, create: branches } },
      });
    } else {
      await tx.membership.create({
        data: { tenantId, userId, ...access, branches: { create: branches } },
      });
    }
  }

  /** One that this person may manage and that is still open. */
  private async find(
    tx: Prisma.TransactionClient,
    tenantId: string,
    access: RequestAccess,
    id: string,
  ): Promise<Invitation> {
    const found = await tx.staffInvitation.findFirst({
      where: { tenantId, id, ...OPEN },
      include: { branches: true },
    });
    if (!found) throw notFound();
    const branchIds = found.branches.map(({ branchId }) => branchId);
    assertCanManage(access, { allBranches: found.allBranches, branchIds });
    return found;
  }

  /** Two requests at the same moment: only the first finds it open. */
  private async changeOpen(
    tx: Prisma.TransactionClient,
    { tenantId, id }: Invitation,
    data: Prisma.StaffInvitationUpdateManyMutationInput,
    also: Prisma.StaffInvitationWhereInput = {},
  ): Promise<void> {
    const where = { tenantId, id, ...OPEN, ...also };
    const { count } = await tx.staffInvitation.updateMany({ where, data });
    if (count !== 1) throw invalidInvitation();
  }

  private async countMessage(tenantId: string, contact: string): Promise<void> {
    await this.limiter.attempt(LIMITS.inviteContact, contact);
    await this.limiter.attempt(LIMITS.inviteInstitute, tenantId);
  }

  private async send(tx: Prisma.TransactionClient, invitation: Invitation, token: string) {
    const { tenantId } = invitation;
    const { name } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    await queueMessage(tx, this.keys, tenantId, 'staff.invitation', {
      ...contactOf(invitation),
      template: 'staff_invitation',
      values: {
        institute: name,
        // After "#" the token never reaches a server log.
        link: `${this.env.WEB_URL}/invitation#${token}`,
        hours: `${INVITATION_HOURS}`,
      },
    });
  }

  private async shown(tx: Prisma.TransactionClient, invitation: Invitation): Promise<Staff> {
    const rows = [{ ...invitation, status: 'invited' as const }];
    return (await shownStaff(tx, invitation.tenantId, rows))[0]!;
  }

  private audit(
    tx: Prisma.TransactionClient,
    userId: string,
    action: string,
    { id, tenantId, name, phone, email, role, roleId, allBranches, branches }: Invitation,
  ) {
    const branchIds = branches.map(({ branchId }) => branchId);
    return recordAudit(tx, {
      tenantId,
      actor: { type: 'user', userId },
      action,
      recordType: 'staff_invitation',
      recordId: id,
      after: { name, phone, email, role, roleId, allBranches, branchIds },
      requestId: this.logs.requestId(),
    });
  }
}
