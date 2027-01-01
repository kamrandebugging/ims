import { Inject, Injectable } from '@nestjs/common';
import {
  addDays,
  type CreateDiscount,
  dayOf,
  type Discount,
  type DiscountList,
  type DiscountListQuery,
  discountSchema,
  findScope,
  today,
} from '@ims/contracts';
import { discountFits, lockEnrollment, type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { AuditTrail } from '../academics/audit-trail.js';
import { notActive } from '../academics/errors.js';
import { assertInBranch, branchScope } from '../access/branch-scope.js';
import { notPermitted } from '../access/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import {
  discountDates,
  discountDecided,
  discountNotRunning,
  discountTooLarge,
  noFeePlan,
} from './errors.js';
import { visibleEnrollment } from './visible-enrollment.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.DiscountGetPayload<object>;

@Injectable()
export class DiscountsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  list(
    { tenantId }: Principal,
    access: RequestAccess,
    query: DiscountListQuery,
  ): Promise<DiscountList> {
    // A parent sees the discounts in the fee of the child, not who asked for them and why.
    if (access.scope !== 'all') throw notPermitted();
    const { limit, cursor, status, enrollment_id: enrollmentId } = query;
    return withInstitute(this.db, tenantId, async (tx) => {
      const branchId = await branchScope(tx, access, query.branch_id);
      const found = await tx.discount.findMany({
        where: {
          tenantId,
          ...(branchId && { branchId }),
          ...(status && { status }),
          ...(enrollmentId && { enrollmentId }),
          ...(cursor && { id: { lt: cursor } }),
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const data = await this.shown(tx, tenantId, found.slice(0, limit));
      const hasMore = found.length > limit;
      return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
    });
  }

  create(principal: Principal, access: RequestAccess, wanted: CreateDiscount): Promise<Discount> {
    const { tenantId, userId } = principal;
    const { enrollmentId, kind, reason } = wanted;
    const approves = findScope(access.permissions, 'discount.create') !== null;
    return withInstitute(this.db, tenantId, async (tx) => {
      const { enrollment } = await visibleEnrollment(tx, principal, access, enrollmentId);
      const batch = assertInBranch(
        access,
        await tx.batch.findFirst({ where: { tenantId, id: enrollment.batchId } }),
      );
      await lockEnrollment(tx, enrollmentId);
      if (enrollment.status !== 'active') throw notActive();
      const session = await tx.academicSession.findFirst({
        where: { tenantId, id: batch.academicSessionId },
      });
      const joined = dayOf(enrollment.startedOn);
      const startsOn = wanted.startsOn ?? (today() > joined ? today() : joined);
      const endsOn = wanted.endsOn ?? dayOf(session!.endDate);
      if (startsOn < joined || endsOn < startsOn) throw discountDates();
      const data = {
        tenantId,
        branchId: batch.branchId,
        enrollmentId,
        kind,
        amountPaisa: wanted.kind === 'fixed' ? BigInt(wanted.amountPaisa) : null,
        percent: wanted.kind === 'percent' ? wanted.percent : null,
        reason,
        startsOn: new Date(startsOn),
        endsOn: new Date(endsOn),
        requestedBy: userId,
        ...(approves && { status: 'approved', decidedBy: userId, decidedAt: new Date() }),
      };
      await this.assertFits(tx, tenantId, enrollment, data);
      const row = await tx.discount.create({ data });
      const [discount] = await this.shown(tx, tenantId, [row]);
      const action = approves ? 'discount.create' : 'discount.request';
      await this.audit.record(tx, principal, action, row.id, discount!, undefined, reason);
      return discount!;
    });
  }

  /** The first decision counts and stays. */
  decide(
    principal: Principal,
    access: RequestAccess,
    id: string,
    status: 'approved' | 'rejected',
    note: string | null,
  ): Promise<Discount> {
    const { tenantId, userId: decidedBy } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const where = { tenantId, id };
      const { enrollmentId } = assertInBranch(access, await tx.discount.findFirst({ where }));
      await lockEnrollment(tx, enrollmentId);
      const found = (await tx.discount.findFirst({ where }))!;
      if (found.status !== 'pending') throw discountDecided();
      if (status === 'approved') {
        const enrollment = (await tx.enrollment.findFirst({
          where: { tenantId, id: enrollmentId },
        }))!;
        if (enrollment.status !== 'active') throw notActive();
        // The fee or the other discounts can be different since the request.
        await this.assertFits(tx, tenantId, enrollment, found);
      }
      await tx.discount.updateMany({
        where: { ...where, status: 'pending' },
        data: { status, note, decidedBy, decidedAt: new Date() },
      });
      const verb = status === 'approved' ? 'approve' : 'reject';
      const before = { status: 'pending' };
      await this.audit.record(tx, principal, `discount.${verb}`, id, { status, note }, before);
      const row = await tx.discount.findFirst({ where });
      return (await this.shown(tx, tenantId, [row!]))[0]!;
    });
  }

  /** From today on it does not count any more. Invoices that were made keep it. */
  end(principal: Principal, access: RequestAccess, id: string): Promise<Discount> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const where = { tenantId, id };
      const { enrollmentId } = assertInBranch(access, await tx.discount.findFirst({ where }));
      await lockEnrollment(tx, enrollmentId);
      const found = (await tx.discount.findFirst({ where }))!;
      if (found.status !== 'approved' || dayOf(found.endsOn) < today()) throw discountNotRunning();
      const before = { endsOn: dayOf(found.endsOn) };
      const beforeFirst = addDays(dayOf(found.startsOn), -1);
      const yesterday = addDays(today(), -1);
      // One that starts later, or today, never counts.
      const endsOn = beforeFirst > yesterday ? beforeFirst : yesterday;
      await tx.discount.updateMany({ where, data: { endsOn: new Date(endsOn) } });
      await this.audit.record(tx, principal, 'discount.end', id, { endsOn }, before);
      const row = await tx.discount.findFirst({ where });
      return (await this.shown(tx, tenantId, [row!]))[0]!;
    });
  }

  private async assertFits(
    tx: Transaction,
    tenantId: string,
    enrollment: { id: string; batchId: string },
    discount: Parameters<typeof discountFits>[3],
  ): Promise<void> {
    const answer = await discountFits(tx, tenantId, enrollment, discount);
    if (answer === 'no_plan') throw noFeePlan();
    if (answer === 'too_large') throw discountTooLarge();
  }

  private async shown(tx: Transaction, tenantId: string, rows: Row[]): Promise<Discount[]> {
    const enrollments = await tx.enrollment.findMany({
      where: { tenantId, id: { in: rows.map(({ enrollmentId }) => enrollmentId) } },
    });
    const students = await tx.student.findMany({
      where: { tenantId, id: { in: enrollments.map(({ studentId }) => studentId) } },
    });
    const people = await tx.user.findMany({
      where: {
        id: { in: rows.flatMap((row) => [row.requestedBy, row.decidedBy ?? row.requestedBy]) },
      },
      select: { id: true, name: true },
    });
    const nameOf = (userId: string) => people.find(({ id }) => id === userId)!.name;
    return rows.map((row) => {
      const { studentId } = enrollments.find(({ id }) => id === row.enrollmentId)!;
      return discountSchema.parse({
        ...row,
        student: students.find(({ id }) => id === studentId),
        amountPaisa: row.amountPaisa === null ? null : Number(row.amountPaisa),
        startsOn: dayOf(row.startsOn),
        endsOn: dayOf(row.endsOn),
        requestedBy: nameOf(row.requestedBy),
        requestedAt: row.createdAt.toISOString(),
        decision: row.decidedAt && {
          by: nameOf(row.decidedBy!),
          at: row.decidedAt.toISOString(),
          note: row.note,
        },
      });
    });
  }
}
