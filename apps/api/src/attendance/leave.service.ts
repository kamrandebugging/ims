import { Inject, Injectable } from '@nestjs/common';
import {
  dayOf,
  type Leave,
  type LeaveList,
  type LeaveListQuery,
  leaveSchema,
  type RequestLeave,
  today,
} from '@ims/contracts';
import { type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { AuditTrail } from '../academics/audit-trail.js';
import { notPermitted } from '../access/errors.js';
import { notFound } from '../auth/errors.js';
import { Keys } from '../auth/keys.js';
import { queueMessage } from '../auth/login-codes.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { visibleStudents } from '../students/own-students.js';
import { leaveInPast, leaveOverlaps } from './errors.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.LeaveRequestGetPayload<object>;

@Injectable()
export class LeaveService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Keys) private readonly keys: Keys,
  ) {}

  /** A parent gets the requests of the children, and a teacher those of the own batches. */
  list(principal: Principal, access: RequestAccess, query: LeaveListQuery): Promise<LeaveList> {
    const { limit, cursor, status, student_id: studentId } = query;
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const students = await tx.student.findMany({
        where: {
          AND: [
            await visibleStudents(tx, principal, access),
            ...(studentId ? [{ id: studentId }] : []),
          ],
        },
        select: { id: true },
      });
      const found = await tx.leaveRequest.findMany({
        where: {
          tenantId,
          studentId: { in: students.map(({ id }) => id) },
          ...(status && { status }),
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

  /** From a parent for an own child, or from the office for a parent who called. */
  async request(
    principal: Principal,
    access: RequestAccess,
    { studentId, fromDate, toDate, reason }: RequestLeave,
  ): Promise<Leave> {
    const { tenantId, userId: requestedBy, role } = principal;
    const office = access.permissions.some(({ permission }) => permission === 'student.manage');
    if (role !== 'parent' && !office) throw notPermitted();
    if (!office && fromDate < today()) throw leaveInPast();
    const dates = { fromDate: new Date(fromDate), toDate: new Date(toDate) };
    try {
      return await withInstitute(this.db, tenantId, async (tx) => {
        const visible = await visibleStudents(tx, principal, access);
        const student = await tx.student.findFirst({
          where: { AND: [visible, { id: studentId }] },
        });
        if (!student) throw notFound();
        const same = await tx.leaveRequest.findFirst({
          where: {
            tenantId,
            studentId,
            status: { in: ['pending', 'approved'] },
            fromDate: { lte: dates.toDate },
            toDate: { gte: dates.fromDate },
          },
        });
        if (same) throw leaveOverlaps();
        const row = await tx.leaveRequest.create({
          data: { tenantId, studentId, ...dates, reason, requestedBy },
        });
        await this.tellTeachers(tx, tenantId, student, { fromDate, toDate });
        const after = { studentId, fromDate, toDate, reason };
        await this.audit.record(tx, principal, 'leave_request.create', row.id, after);
        return (await this.shown(tx, tenantId, [row]))[0]!;
      });
    } catch (error) {
      // Two requests at the same moment: the database refuses the second.
      if (String((error as Error).message).includes('leave_requests_no_overlap')) {
        throw leaveOverlaps();
      }
      throw error;
    }
  }

  /** The teachers of the batches that the child is in, each once. */
  private async tellTeachers(
    tx: Transaction,
    tenantId: string,
    { id: studentId, name: studentName }: { id: string; name: string },
    dates: { fromDate: string; toDate: string },
  ): Promise<void> {
    const enrolled = await tx.enrollment.findMany({
      where: { tenantId, studentId, status: 'active' },
    });
    const batches = await tx.batch.findMany({
      where: { tenantId, id: { in: enrolled.map(({ batchId }) => batchId) } },
    });
    const teachers = await tx.membership.findMany({
      where: {
        tenantId,
        status: 'active',
        id: { in: batches.flatMap(({ teacherId }) => teacherId ?? []) },
      },
    });
    const people = await tx.user.findMany({
      where: { id: { in: teachers.map(({ userId }) => userId) } },
      select: { id: true, phone: true, email: true },
    });
    for (const { phone, email } of people) {
      const to = phone ? { phone } : email ? { email } : null;
      if (!to) continue;
      const message = {
        to,
        template: 'leave_requested' as const,
        values: { studentName, ...dates },
      };
      await queueMessage(tx, this.keys, tenantId, 'leave.requested', message);
    }
  }

  private async shown(tx: Transaction, tenantId: string, rows: Row[]): Promise<Leave[]> {
    const students = await tx.student.findMany({
      where: { tenantId, id: { in: rows.map(({ studentId }) => studentId) } },
    });
    const people = await tx.user.findMany({
      where: { id: { in: rows.flatMap(({ decidedBy }) => decidedBy ?? []) } },
      select: { id: true, name: true },
    });
    return rows.map((row) =>
      leaveSchema.parse({
        ...row,
        student: students.find(({ id }) => id === row.studentId),
        fromDate: dayOf(row.fromDate),
        toDate: dayOf(row.toDate),
        requestedAt: row.createdAt.toISOString(),
        decision: row.decidedAt && {
          by: people.find(({ id }) => id === row.decidedBy)!.name,
          at: row.decidedAt.toISOString(),
          note: row.note,
        },
      }),
    );
  }
}
