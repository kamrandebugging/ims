import { Inject, Injectable } from '@nestjs/common';
import {
  type Batch,
  type BatchKind,
  type BatchList,
  type BatchListQuery,
  batchSchema,
  type BatchTime,
  batchTimeSchema,
  type CreateBatch,
  dayOf,
  timesOverlap,
  today,
  type UpdateBatch,
} from '@ims/contracts';
import { lockInstitute, planClasses, type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { assertInBranch, canSee } from '../access/branch-scope.js';
import { assertOpenBranch } from '../admissions/new-application.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { AuditTrail } from './audit-trail.js';
import {
  capacityTooSmall,
  courseUnknown,
  nameTaken,
  sessionUnknown,
  teacherBusy,
} from './errors.js';
import { assertTeaches, namesOf } from './teachers.js';
import { visibleBatches } from './visible-batches.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.BatchGetPayload<object>;

const KINDS: Record<string, BatchKind> = {
  course_batch: 'batch',
  class_section: 'section',
  program_semester: 'semester',
};
@Injectable()
export class BatchesService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  list(principal: Principal, access: RequestAccess, query: BatchListQuery): Promise<BatchList> {
    const { limit, cursor, status, course_id: courseId } = query;
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const visible = await visibleBatches(tx, principal, access, query.branch_id);
      const found = await tx.batch.findMany({
        where: {
          AND: [
            visible,
            {
              ...(status && { status }),
              ...(courseId && { courseId }),
              ...(query.academic_session_id && { academicSessionId: query.academic_session_id }),
              ...(cursor && { id: { lt: cursor } }),
            },
          ],
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const data = await this.shown(tx, access, found.slice(0, limit));
      const hasMore = found.length > limit;
      return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
    });
  }

  get(principal: Principal, access: RequestAccess, id: string): Promise<Batch> {
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const visible = await visibleBatches(tx, principal, access);
      const row = await tx.batch.findFirst({ where: { AND: [visible, { id }] } });
      if (!row) throw notFound();
      return this.one(tx, access, row);
    });
  }

  create(principal: Principal, access: RequestAccess, input: CreateBatch): Promise<Batch> {
    const { tenantId } = principal;
    const { times, kind, combined = false, ...data } = input;
    return this.write(tenantId, async (tx) => {
      assertInBranch(access, input);
      await assertOpenBranch(tx, tenantId, input.branchId);
      const course = await tx.course.findFirst({
        where: { tenantId, id: input.courseId, status: 'active' },
      });
      if (!course) throw courseUnknown();
      const session = await tx.academicSession.findFirst({
        where: { tenantId, id: input.academicSessionId },
      });
      if (!session || dayOf(session.endDate) < today()) throw sessionUnknown();
      if (input.teacherId) await assertTeaches(tx, tenantId, input.teacherId, input.branchId);
      const settings = await tx.tenantSettings.findUniqueOrThrow({ where: { tenantId } });

      const busy = await this.otherBatches(tx, access, { ...data, tenantId }, times);
      if (busy.length > 0 && !combined) throw teacherBusy(busy);

      const row = await tx.batch.create({
        data: {
          ...data,
          combined: busy.length > 0,
          tenantId,
          kind: kind ?? KINDS[settings.grouping]!,
        },
      });
      await this.setTimes(tx, row, times);
      await planClasses(tx, tenantId, today(), row.id);
      const batch = await this.one(tx, access, row);
      await this.audit.record(tx, principal, 'batch.create', row.id, recorded(batch));
      return batch;
    });
  }

  update(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { times, combined, ...data }: UpdateBatch,
  ): Promise<Batch> {
    const { tenantId } = principal;
    return this.write(tenantId, async (tx) => {
      const found = assertInBranch(access, await tx.batch.findFirst({ where: { tenantId, id } }));
      const before = await this.one(tx, access, found);
      if (data.teacherId && data.teacherId !== found.teacherId) {
        await assertTeaches(tx, tenantId, data.teacherId, found.branchId);
      }
      const after = { ...found, ...data };
      const busy =
        after.status === 'active'
          ? await this.otherBatches(tx, access, after, times ?? before.times)
          : [];
      // A change of something else does not ask again about what was there before.
      const moved =
        after.teacherId !== found.teacherId ||
        after.status !== found.status ||
        (times !== undefined && !sameTimes(times, before.times));
      if (moved && busy.length > 0 && !combined) throw teacherBusy(busy);
      const together = busy.length > 0 && (combined ?? (!moved && found.combined));
      // The update locks the row, so nobody takes a place before the count.
      const row = await tx.batch.update({
        where: { tenantId_id: { tenantId, id } },
        data: { ...data, combined: together },
      });
      if (times) await this.setTimes(tx, row, times);
      // Today stays as it is: a class may be going on.
      const tomorrow = today(new Date(Date.now() + 86_400_000));
      if (times || data.status) await planClasses(tx, tenantId, tomorrow, id);
      if (data.teacherId !== undefined) {
        await tx.classSession.updateMany({
          where: {
            tenantId,
            batchId: id,
            status: 'scheduled',
            attendanceSavedAt: null,
            date: { gte: new Date(today()) },
          },
          data: { teacherId: data.teacherId },
        });
      }
      const batch = await this.one(tx, access, row);
      if (data.capacity !== undefined && batch.places.free < 0) throw capacityTooSmall();
      await this.audit.record(tx, principal, 'batch.update', id, recorded(batch), recorded(before));
      return batch;
    });
  }

  /** The names of the teacher's other batches at these times. Null: in a hidden branch. */
  private async otherBatches(
    tx: Transaction,
    access: RequestAccess,
    batch: Pick<Row, 'tenantId' | 'teacherId' | 'academicSessionId'> & { id?: string },
    times: BatchTime[],
  ): Promise<(string | null)[]> {
    const { tenantId, teacherId, academicSessionId, id } = batch;
    if (!teacherId) return [];
    const theirs = await tx.batch.findMany({
      where: { tenantId, status: 'active', teacherId, academicSessionId },
      orderBy: { id: 'asc' },
    });
    const others = theirs.filter((other) => other.id !== id);
    const taken = await tx.batchTime.findMany({
      where: { tenantId, batchId: { in: others.map((other) => other.id) } },
    });
    return others
      .filter((other) =>
        taken.some(
          (busy) => busy.batchId === other.id && times.some((time) => timesOverlap(time, busy)),
        ),
      )
      .map(({ branchId, name }) => (canSee(access, branchId) ? name : null));
  }

  private async setTimes(tx: Transaction, { tenantId, id: batchId }: Row, times: BatchTime[]) {
    await tx.batchTime.deleteMany({ where: { tenantId, batchId } });
    await tx.batchTime.createMany({ data: times.map((time) => ({ ...time, tenantId, batchId })) });
  }

  private async one(tx: Transaction, access: RequestAccess, row: Row): Promise<Batch> {
    return (await this.shown(tx, access, [row]))[0]!;
  }

  private async shown(tx: Transaction, access: RequestAccess, rows: Row[]): Promise<Batch[]> {
    if (rows.length === 0) return [];
    const { tenantId } = rows[0]!;
    const pick = <K extends keyof Row>(field: K) => ({
      tenantId,
      id: { in: [...new Set(rows.flatMap((row) => row[field] ?? []))] as string[] },
    });
    const courses = await tx.course.findMany({ where: pick('courseId') });
    const sessions = await tx.academicSession.findMany({ where: pick('academicSessionId') });
    const teachers = await namesOf(tx, tenantId, pick('teacherId').id.in);
    // Other batches of the same teachers, for the warnings.
    const theirs = await tx.batch.findMany({
      where: { tenantId, status: 'active', teacherId: { in: pick('teacherId').id.in } },
      orderBy: { id: 'asc' },
    });
    const ids = rows.map(({ id }) => id);
    const times = await tx.batchTime.findMany({
      where: { tenantId, batchId: { in: [...new Set([...ids, ...theirs.map(({ id }) => id)])] } },
    });
    const used = await tx.enrollment.groupBy({
      by: ['batchId'],
      where: { tenantId, batchId: { in: ids }, status: 'active' },
      _count: true,
    });
    const timesOf = (batchId: string) =>
      times
        .filter((time) => time.batchId === batchId)
        .map(({ weekday, startsAt, endsAt }) =>
          batchTimeSchema.parse({ weekday, startsAt, endsAt }),
        )
        .sort((a, b) => a.weekday - b.weekday || a.startsAt.localeCompare(b.startsAt));
    const warningsOf = (row: Row) =>
      theirs
        .filter(
          (other) =>
            row.status === 'active' &&
            other.id !== row.id &&
            other.teacherId === row.teacherId &&
            // Two sessions never have a day in common.
            other.academicSessionId === row.academicSessionId,
        )
        .flatMap((other) =>
          timesOf(row.id)
            .filter((time) => timesOf(other.id).some((busy) => timesOverlap(time, busy)))
            .map((time) => ({
              code: 'TEACHER_BUSY',
              batch: canSee(access, other.branchId) ? { id: other.id, name: other.name } : null,
              time,
              combined: row.combined || other.combined,
            })),
        );
    return rows.map((row) => {
      const taken = used.find(({ batchId }) => batchId === row.id)?._count ?? 0;
      return batchSchema.parse({
        ...row,
        course: courses.find(({ id }) => id === row.courseId),
        academicSession: sessions.find(({ id }) => id === row.academicSessionId),
        teacher: teachers.find(({ id }) => id === row.teacherId) ?? null,
        places: { used: taken, free: row.capacity - taken },
        times: timesOf(row.id),
        warnings: warningsOf(row),
      });
    });
  }

  private async write<T>(tenantId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      return await withInstitute(this.db, tenantId, async (tx) => {
        await lockInstitute(tx, tenantId);
        return work(tx);
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw nameTaken();
      throw error;
    }
  }
}

const sameTimes = (one: BatchTime[], two: BatchTime[]) => {
  const key = (times: BatchTime[]) =>
    times
      .map(({ weekday, startsAt, endsAt }) => `${weekday} ${startsAt} ${endsAt}`)
      .sort()
      .join();
  return key(one) === key(two);
};

/** What the audit log keeps: not the counts and warnings, which change by themselves. */
function recorded({ name, status, branchId, course, academicSession, teacher, ...rest }: Batch) {
  const { room, capacity, times, kind, warnings } = rest;
  const combinedWith = warnings
    .filter((one) => one.combined)
    .map(({ batch }) => batch?.name ?? null);
  const names = {
    course: course.name,
    academicSession: academicSession.name,
    teacher: teacher?.name ?? null,
  };
  const together = combinedWith.length > 0 ? { combinedWith } : {};
  return { name, kind, status, branchId, ...names, room, capacity, times, ...together };
}
