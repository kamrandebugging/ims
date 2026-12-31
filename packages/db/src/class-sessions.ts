import { dayOf } from '@ims/contracts';
import type { Prisma } from './generated/prisma/client.js';

/** How far ahead the classes are planned. */
export const PLANNED_DAYS = 14;

const DAY = 86_400_000;

/**
 * Makes the classes from the weekly times of the batches, up to two weeks after a day.
 * Running it again adds nothing. Planned classes that do not fit the times any more are
 * removed, and cancelled ones stay. The institute must be locked, so that the times do not
 * change in between.
 */
export async function planClasses(
  tx: Prisma.TransactionClient,
  tenantId: string,
  from: string,
  batchId?: string,
): Promise<number> {
  const first = new Date(from);
  const last = new Date(first.getTime() + (PLANNED_DAYS - 1) * DAY);
  const batches = await tx.batch.findMany({
    where: { tenantId, status: 'active', ...(batchId && { id: batchId }) },
  });
  const times = await tx.batchTime.findMany({
    where: { tenantId, batchId: { in: batches.map(({ id }) => id) } },
  });
  const sessions = await tx.academicSession.findMany({ where: { tenantId } });
  const days = Array.from({ length: PLANNED_DAYS }, (_, i) => new Date(first.getTime() + i * DAY));
  const wanted = batches.flatMap((batch) => {
    const session = sessions.find(({ id }) => id === batch.academicSessionId)!;
    return days
      .filter((date) => date >= session.startDate && date <= session.endDate)
      .flatMap((date) =>
        times
          // Sunday is 0 in JavaScript and 7 here.
          .filter((time) => time.batchId === batch.id && time.weekday === (date.getUTCDay() || 7))
          .map(({ startsAt, endsAt }) => ({
            tenantId,
            batchId: batch.id,
            date,
            startsAt,
            endsAt,
            teacherId: batch.teacherId,
          })),
      );
  });

  const keyOf = (one: { batchId: string; date: Date; startsAt: string; endsAt: string }) =>
    [one.batchId, dayOf(one.date), one.startsAt, one.endsAt].join();
  const keys = new Set(wanted.map(keyOf));
  const planned = await tx.classSession.findMany({
    where: {
      tenantId,
      status: 'scheduled',
      // A class with attendance never changes.
      attendanceSavedAt: null,
      date: { gte: first, lte: last },
      ...(batchId && { batchId }),
    },
  });
  const old = planned.filter((one) => !keys.has(keyOf(one))).map(({ id }) => id);
  if (old.length > 0) await tx.classSession.deleteMany({ where: { tenantId, id: { in: old } } });
  if (wanted.length === 0) return 0;
  const { count } = await tx.classSession.createMany({ data: wanted, skipDuplicates: true });
  return count;
}
