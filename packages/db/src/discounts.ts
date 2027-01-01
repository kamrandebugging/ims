import { dayOf } from '@ims/contracts';
import type { Prisma } from './generated/prisma/client.js';
import { choosePlan, startedPlans } from './fees.js';

type Transaction = Prisma.TransactionClient;

/** How much is taken off: a fixed amount in paisa, or a percentage of the fee. */
export interface Reduction {
  amountPaisa: bigint | null;
  percent: number | null;
}

/** A percentage is rounded to the nearest paisa. */
export const reductionOf = ({ amountPaisa, percent }: Reduction, feePaisa: bigint): bigint =>
  amountPaisa ?? (feePaisa * BigInt(percent ?? 0) + 50n) / 100n;

/** What each discount takes off, the oldest first. Together never more than the fee. */
export function applyDiscounts<T extends Reduction & { id: string }>(
  feePaisa: bigint,
  discounts: readonly T[],
): { id: string; amountPaisa: bigint }[] {
  let left = feePaisa;
  return [...discounts]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((discount) => {
      const wanted = reductionOf(discount, feePaisa);
      const amountPaisa = wanted < left ? wanted : left;
      left -= amountPaisa;
      return { id: discount.id, amountPaisa };
    });
}

/** The approved discounts of an enrolment on a day. Requests do not count. */
export async function discountsOn(
  tx: Transaction,
  tenantId: string,
  enrollmentId: string,
  feePaisa: bigint,
  day: string,
) {
  const date = new Date(day);
  const approved = await tx.discount.findMany({
    where: {
      tenantId,
      enrollmentId,
      status: 'approved',
      startsOn: { lte: date },
      endsOn: { gte: date },
    },
  });
  return applyDiscounts(feePaisa, approved);
}

/**
 * Whether a discount, with the approved ones, stays within the fee on each of its days. The
 * enrolment must be locked, so that no other discount is approved in between.
 */
export async function discountFits(
  tx: Transaction,
  tenantId: string,
  enrollment: { id: string; batchId: string },
  discount: Reduction & { startsOn: Date; endsOn: Date },
): Promise<'fits' | 'too_large' | 'no_plan'> {
  const { startsOn, endsOn } = discount;
  const plans = await startedPlans(tx, tenantId, enrollment, dayOf(endsOn));
  const others = await tx.discount.findMany({
    where: {
      tenantId,
      enrollmentId: enrollment.id,
      status: 'approved',
      startsOn: { lte: endsOn },
      endsOn: { gte: startsOn },
    },
  });
  // The sum can only grow, or the fee fall, on a day when something starts.
  const days = [startsOn, ...plans.map((p) => p.startsOn), ...others.map((o) => o.startsOn)];
  for (const day of days.filter((one) => one >= startsOn)) {
    const plan = choosePlan(plans.filter((one) => one.startsOn <= day));
    if (!plan) return 'no_plan';
    const sum = others
      .filter((one) => one.startsOn <= day && one.endsOn >= day)
      .reduce(
        (total, one) => total + reductionOf(one, plan.amountPaisa),
        reductionOf(discount, plan.amountPaisa),
      );
    if (sum > plan.amountPaisa) return 'too_large';
  }
  return 'fits';
}

/**
 * Gives a new enrolment the discounts of the one that a transfer closed, from the day of the
 * transfer to their own last day. What the owner approved stays approved. A request that waits
 * goes on as a new one. They are not compared with the new fee: an invoice never takes more
 * than the fee. Returns the new ids.
 */
export async function moveDiscounts(
  tx: Transaction,
  tenantId: string,
  { from, to, day, movedBy }: Move,
): Promise<string[]> {
  const date = new Date(day);
  const found = await tx.discount.findMany({
    where: {
      tenantId,
      enrollmentId: from,
      status: { in: ['approved', 'pending'] },
      endsOn: { gte: date },
    },
    orderBy: { id: 'asc' },
  });
  const moved: string[] = [];
  for (const { id, kind, amountPaisa, percent, reason, status, ...old } of found) {
    const { requestedBy, decidedBy, decidedAt, note, startsOn, endsOn } = old;
    const row = await tx.discount.create({
      data: {
        ...{ tenantId, branchId: to.branchId, enrollmentId: to.id },
        ...{ kind, amountPaisa, percent, reason, status, requestedBy, decidedBy, decidedAt, note },
        startsOn: startsOn > date ? startsOn : date,
        endsOn,
      },
    });
    moved.push(row.id);
    if (status === 'pending') {
      await tx.discount.updateMany({
        where: { tenantId, id, status },
        data: {
          ...{ status: 'rejected', decidedBy: movedBy, decidedAt: new Date() },
          note: 'The student moved. The request goes on with the new batch.',
        },
      });
    }
  }
  return moved;
}

interface Move {
  /** The enrolment that the transfer closed. */
  from: string;
  /** The new one, with the branch of its batch. */
  to: { id: string; branchId: string };
  day: string;
  movedBy: string;
}

/** Makes changes to the fees of one enrolment wait for each other. */
export async function lockEnrollment(tx: Transaction, enrollmentId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM enrollments WHERE id = ${enrollmentId}::uuid FOR NO KEY UPDATE`;
}
