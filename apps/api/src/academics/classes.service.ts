import { Inject, Injectable } from '@nestjs/common';
import {
  type ClassList,
  type ClassListQuery,
  type ClassSession,
  classSessionSchema,
  dayOf,
  today,
  type UpdateClass,
} from '@ims/contracts';
import { type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { assertInBranch } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { AuditTrail } from './audit-trail.js';
import { attendanceSaved, cancelledClass, sameTeacher } from './errors.js';
import { assertTeaches, namesOf } from './teachers.js';
import { lockClass, visibleClasses } from './visible-classes.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.ClassSessionGetPayload<object>;

@Injectable()
export class ClassesService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** The classes of one day, in the order of the clock. A teacher gets their own. */
  list(principal: Principal, access: RequestAccess, query: ClassListQuery): Promise<ClassList> {
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const visible = await visibleClasses(tx, principal, access, query.branch_id);
      const rows = await tx.classSession.findMany({
        where: {
          AND: [
            visible,
            {
              date: new Date(query.date ?? today()),
              ...(query.batch_id && { batchId: query.batch_id }),
            },
          ],
        },
        orderBy: { id: 'asc' },
      });
      const data = await this.shown(tx, rows);
      return { data: data.sort((a, b) => a.startsAt.localeCompare(b.startsAt)) };
    });
  }

  update(
    principal: Principal,
    access: RequestAccess,
    id: string,
    change: UpdateClass,
  ): Promise<ClassSession> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const { row, branchId } = await this.find(tx, tenantId, access, id);
      if (row.attendanceSavedAt) throw attendanceSaved();
      const { substituteId } = row;
      const before = { status: row.status, reason: row.cancelReason, substituteId };
      const data = await this.changed(tx, row, branchId, change);
      const updated = await tx.classSession.update({
        where: { tenantId_id: { tenantId, id } },
        data,
      });
      const after = {
        status: updated.status,
        reason: updated.cancelReason,
        substituteId: updated.substituteId,
      };
      await this.audit.record(tx, principal, 'class_session.update', id, after, before);
      return (await this.shown(tx, [updated]))[0]!;
    });
  }

  private async find(tx: Transaction, tenantId: string, access: RequestAccess, id: string) {
    // Nobody saves the attendance of the class while it changes.
    await lockClass(tx, id);
    const row = await tx.classSession.findFirst({ where: { tenantId, id } });
    if (!row) throw notFound();
    const where = { tenantId, id: row.batchId };
    const { branchId } = assertInBranch(access, await tx.batch.findFirst({ where }));
    return { row, branchId };
  }

  private async changed(tx: Transaction, row: Row, branchId: string, change: UpdateClass) {
    if ('status' in change) {
      const cancelReason = change.status === 'cancelled' ? change.reason : null;
      return { status: change.status, cancelReason };
    }
    const { substituteId } = change;
    if (row.status === 'cancelled') throw cancelledClass();
    if (substituteId === row.teacherId && substituteId) throw sameTeacher();
    if (substituteId) await assertTeaches(tx, row.tenantId, substituteId, branchId);
    return { substituteId };
  }

  private async shown(tx: Transaction, rows: Row[]): Promise<ClassSession[]> {
    if (rows.length === 0) return [];
    const { tenantId } = rows[0]!;
    const batches = await tx.batch.findMany({
      where: { tenantId, id: { in: rows.map(({ batchId }) => batchId) } },
    });
    const courses = await tx.course.findMany({
      where: { tenantId, id: { in: batches.map(({ courseId }) => courseId) } },
    });
    const people = await namesOf(
      tx,
      tenantId,
      rows
        .flatMap((row) => [row.teacherId, row.substituteId, row.taughtById])
        .filter((id) => id !== null),
    );
    const person = (wanted: string | null) => people.find(({ id }) => id === wanted) ?? null;
    return rows.map((row) => {
      const batch = batches.find(({ id }) => id === row.batchId)!;
      return classSessionSchema.parse({
        ...row,
        batch,
        course: courses.find(({ id }) => id === batch.courseId),
        branchId: batch.branchId,
        room: batch.room,
        teacher: person(row.teacherId),
        substitute: person(row.substituteId),
        taughtBy: person(row.taughtById),
        date: dayOf(row.date),
      });
    });
  }
}
