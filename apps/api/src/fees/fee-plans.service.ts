import { Inject, Injectable } from '@nestjs/common';
import {
  type CreateFeePlan,
  dayOf,
  type FeePlan,
  type FeePlanList,
  type FeePlanListQuery,
  feePlanSchema,
} from '@ims/contracts';
import { type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { AuditTrail } from '../academics/audit-trail.js';
import { courseUnknown } from '../academics/errors.js';
import { assertAllBranches, assertInBranch, branchScope } from '../access/branch-scope.js';
import { notPermitted } from '../access/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.FeePlanGetPayload<object>;

/** Plans are added and never changed, so they also say what was charged before. */
@Injectable()
export class FeePlansService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** Plans of a course for everybody in the office, and of a batch only in its branch. */
  list(principal: Principal, access: RequestAccess, query: FeePlanListQuery): Promise<FeePlanList> {
    // A parent sees the fee of the child, not the price list.
    if (access.scope !== 'all') throw notPermitted();
    const { tenantId } = principal;
    const { limit, cursor, course_id: courseId, batch_id: batchId } = query;
    return withInstitute(this.db, tenantId, async (tx) => {
      const branchId = await branchScope(tx, access);
      const batches =
        branchId && (await tx.batch.findMany({ where: { tenantId, branchId } })).map((b) => b.id);
      const found = await tx.feePlan.findMany({
        where: {
          tenantId,
          ...(courseId && { courseId }),
          ...(batchId && { batchId }),
          ...(cursor && { id: { lt: cursor } }),
          ...(batches && { OR: [{ batchId: null }, { batchId: { in: batches } }] }),
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const data = await this.shown(tx, tenantId, found.slice(0, limit));
      const hasMore = found.length > limit;
      return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
    });
  }

  create(
    principal: Principal,
    access: RequestAccess,
    { courseId, batchId, frequency, startsOn, items, amountPaisa }: CreateFeePlan,
  ): Promise<FeePlan> {
    const { tenantId, userId: createdBy } = principal;
    // The price of a course counts in every branch.
    if (!batchId) assertAllBranches(access);
    return withInstitute(this.db, tenantId, async (tx) => {
      const batch =
        batchId &&
        assertInBranch(access, await tx.batch.findFirst({ where: { tenantId, id: batchId } }));
      const course = await tx.course.findFirst({
        where: { tenantId, id: batch ? batch.courseId : courseId!, status: 'active' },
      });
      if (!course) throw courseUnknown();
      const settings = await tx.tenantSettings.findUniqueOrThrow({ where: { tenantId } });
      const row = await tx.feePlan.create({
        data: {
          tenantId,
          courseId: course.id,
          batchId: batchId ?? null,
          frequency: frequency ?? settings.feeBasis,
          amountPaisa: BigInt(amountPaisa),
          startsOn: new Date(startsOn),
          createdBy,
        },
      });
      await tx.feePlanItem.createMany({
        data: items.map((item) => ({
          tenantId,
          feePlanId: row.id,
          kind: item.kind,
          amountPaisa: BigInt(item.amountPaisa),
        })),
      });
      const [plan] = await this.shown(tx, tenantId, [row]);
      await this.audit.record(tx, principal, 'fee_plan.create', row.id, plan!);
      return plan!;
    });
  }

  private async shown(tx: Transaction, tenantId: string, rows: Row[]): Promise<FeePlan[]> {
    const items = await tx.feePlanItem.findMany({
      where: { tenantId, feePlanId: { in: rows.map(({ id }) => id) } },
    });
    const courses = await tx.course.findMany({
      where: { tenantId, id: { in: rows.map(({ courseId }) => courseId) } },
    });
    const batches = await tx.batch.findMany({
      where: { tenantId, id: { in: rows.flatMap(({ batchId }) => batchId ?? []) } },
    });
    return rows.map((row) =>
      feePlanSchema.parse({
        ...row,
        course: courses.find(({ id }) => id === row.courseId),
        batch: batches.find(({ id }) => id === row.batchId) ?? null,
        // The limit of an amount is far below the largest exact number.
        amountPaisa: Number(row.amountPaisa),
        startsOn: dayOf(row.startsOn),
        items: items
          .filter(({ feePlanId }) => feePlanId === row.id)
          .map(({ kind, amountPaisa }) => ({ kind, amountPaisa: Number(amountPaisa) })),
        createdAt: row.createdAt.toISOString(),
      }),
    );
  }
}
