import type { FeeFrequency, FeeItem } from '@ims/contracts';
import type { Prisma } from './generated/prisma/client.js';

type Transaction = Prisma.TransactionClient;
type PlanRow = Prisma.FeePlanGetPayload<object>;

/** What the rules of one day charge for an enrolment. In paisa. */
export interface Fee {
  feePlanId: string;
  frequency: FeeFrequency;
  feePaisa: bigint;
  /** Charged once for an enrolment. */
  items: { kind: FeeItem; amountPaisa: bigint }[];
}

/**
 * Of the plans that have started, the one that counts: a plan of the batch before one of the
 * course, then the latest start. Of two with the same start, the one that was added last.
 */
export function choosePlan<T extends Pick<PlanRow, 'id' | 'batchId' | 'startsOn'>>(
  started: readonly T[],
): T | null {
  const [first] = [...started].sort(
    (a, b) =>
      Number(b.batchId !== null) - Number(a.batchId !== null) ||
      b.startsOn.getTime() - a.startsOn.getTime() ||
      (a.id < b.id ? 1 : -1),
  );
  return first ?? null;
}

/** The plans that count for a batch and have started by a day, in no order. */
export async function startedPlans(
  tx: Transaction,
  tenantId: string,
  { batchId }: { batchId: string },
  day: string,
): Promise<PlanRow[]> {
  const batch = await tx.batch.findFirst({ where: { tenantId, id: batchId } });
  if (!batch) return [];
  return tx.feePlan.findMany({
    where: {
      tenantId,
      courseId: batch.courseId,
      startsOn: { lte: new Date(day) },
      OR: [{ batchId: null }, { batchId }],
    },
  });
}

/**
 * The fee of an enrolment by the rules of a day, before discounts. Every invoice, installment
 * and discount uses it. Null when no plan has started.
 */
export async function feeOn(
  tx: Transaction,
  tenantId: string,
  enrollment: { batchId: string },
  day: string,
): Promise<Fee | null> {
  const plan = choosePlan(await startedPlans(tx, tenantId, enrollment, day));
  if (!plan) return null;
  const items = await tx.feePlanItem.findMany({ where: { tenantId, feePlanId: plan.id } });
  return {
    feePlanId: plan.id,
    frequency: plan.frequency as FeeFrequency,
    feePaisa: plan.amountPaisa,
    items: items.map(({ kind, amountPaisa }) => ({ kind: kind as FeeItem, amountPaisa })),
  };
}
