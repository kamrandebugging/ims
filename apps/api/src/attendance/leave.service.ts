import { Inject, Injectable } from '@nestjs/common';
import {
  type ApproveLeave,
  dayOf,
  type Leave,
  type LeaveList,
  type LeaveListQuery,
  leaveSchema,
  type RejectLeave,
  type RequestLeave,
  today,
} from '@ims/contracts';
import { type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { AuditTrail } from '../academics/audit-trail.js';
import { lockClass } from '../academics/visible-classes.js';
import { notPermitted } from '../access/errors.js';
import { notFound } from '../auth/errors.js';
import { Keys } from '../auth/keys.js';
import { queueMessage } from '../auth/login-codes.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { visibleStudents } from '../students/own-students.js';
import { adminMustApprove, leaveDecided, leaveInPast, leaveOverlaps } from './errors.js';
import { lockOf } from './lock.js';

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

  /**
   * From now on "absent" is saved as "leave" on these days, without an alert. Attendance
   * that says "absent" already becomes "leave" too. Somebody who was there stays so.
   */
  approve(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { note }: ApproveLeave,
  ): Promise<Leave> {
    const { tenantId } = principal;
    return this.decide(principal, access, id, 'approved', note ?? null, async (tx, leave) => {
      const enrollments = await tx.enrollment.findMany({
        where: { tenantId, studentId: leave.studentId },
      });
      const classes = await tx.classSession.findMany({
        where: {
          tenantId,
          batchId: { in: [...new Set(enrollments.map(({ batchId }) => batchId))] },
          attendanceSavedAt: { not: null },
          AND: [{ date: { gte: leave.fromDate } }, { date: { lte: leave.toDate } }],
        },
        orderBy: { id: 'asc' },
      });
      for (const { id: sessionId, date } of classes) {
        await lockClass(tx, sessionId);
        const absent = await tx.attendanceRecord.findMany({
          where: {
            tenantId,
            sessionId,
            enrollmentId: { in: enrollments.map((one) => one.id) },
            status: 'absent',
          },
        });
        if (absent.length === 0) continue;
        if (!lockOf(access, dayOf(date), true).canChange) throw adminMustApprove();
        for (const { id: recordId } of absent) {
          const [status, old] = [{ status: 'leave' }, { status: 'absent' }];
          await tx.attendanceRecord.updateMany({ where: { tenantId, id: recordId }, data: status });
          const why = `Approved leave: ${leave.reason}`;
          await this.audit.record(tx, principal, 'attendance.correct', recordId, status, old, why);
        }
      }
    });
  }

  reject(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { note }: RejectLeave,
  ): Promise<Leave> {
    return this.decide(principal, access, id, 'rejected', note, () => Promise.resolve());
  }

  /** By the office, or by a teacher of the child. The first decision counts. */
  private decide(
    principal: Principal,
    access: RequestAccess,
    id: string,
    status: 'approved' | 'rejected',
    note: string | null,
    then: (tx: Transaction, leave: Row) => Promise<void>,
  ): Promise<Leave> {
    const { tenantId, userId: decidedBy } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const leave = await tx.leaveRequest.findFirst({ where: { tenantId, id } });
      const visible = await visibleStudents(tx, principal, access);
      const student =
        leave &&
        (await tx.student.findFirst({ where: { AND: [visible, { id: leave.studentId }] } }));
      if (!student) throw notFound();
      const { count } = await tx.leaveRequest.updateMany({
        where: { tenantId, id, status: 'pending' },
        data: { status, note, decidedBy, decidedAt: new Date() },
      });
      if (count === 0) throw leaveDecided();
      await then(tx, leave);
      const verb = status === 'approved' ? 'approve' : 'reject';
      await this.audit.record(tx, principal, `leave_request.${verb}`, id, { status, note });
      const row = await tx.leaveRequest.findFirst({ where: { tenantId, id } });
      await this.tellGuardian(tx, tenantId, student.name, row!);
      return (await this.shown(tx, tenantId, [row!]))[0]!;
    });
  }

  /** The decision goes to the main guardian, like every message only with consent. */
  private async tellGuardian(
    tx: Transaction,
    tenantId: string,
    studentName: string,
    { studentId, status, note, ...row }: Row,
  ): Promise<void> {
    const link = await tx.studentGuardian.findFirst({
      where: { tenantId, studentId, isMain: true },
    });
    const guardian =
      link && (await tx.guardian.findFirst({ where: { tenantId, id: link.guardianId } }));
    if (!guardian?.whatsappConsentedAt) return;
    const dates = { fromDate: dayOf(row.fromDate), toDate: dayOf(row.toDate) };
    await queueMessage(tx, this.keys, tenantId, 'leave.decided', {
      to: { phone: guardian.phone },
      template: status === 'approved' ? 'leave_approved' : 'leave_rejected',
      values: { studentName, ...dates, ...(note && { note }) },
    });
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
