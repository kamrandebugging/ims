import { Inject, Injectable } from '@nestjs/common';
import {
  type AttendanceDetail,
  attendanceDetailSchema,
  type AttendanceSheet,
  attendanceSheetSchema,
  type AttendanceStatus,
  type CorrectAttendance,
  dayOf,
  type SaveAttendance,
  today,
} from '@ims/contracts';
import { type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { AuditTrail } from '../academics/audit-trail.js';
import { lockClass, visibleClasses } from '../academics/visible-classes.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { AbsenceAlerts } from './absence-alerts.js';
import {
  attendanceLocked,
  changeOneByOne,
  classCancelled,
  classNotYet,
  reasonNeeded,
  wrongStudents,
} from './errors.js';
import { lockOf } from './lock.js';

type Transaction = Prisma.TransactionClient;
type ClassRow = Prisma.ClassSessionGetPayload<object>;
type RecordRow = Prisma.AttendanceRecordGetPayload<object>;

@Injectable()
export class AttendanceService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(AbsenceAlerts) private readonly alerts: AbsenceAlerts,
  ) {}

  /** The students of a class on its day, with what was saved. */
  sheet(principal: Principal, access: RequestAccess, id: string): Promise<AttendanceSheet> {
    return withInstitute(this.db, principal.tenantId, async (tx) =>
      this.shown(tx, access, await this.find(tx, principal, access, id)),
    );
  }

  /** Sending the same list again changes nothing and tells nobody twice. */
  save(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { records }: SaveAttendance,
  ): Promise<AttendanceSheet> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      await lockClass(tx, id);
      const row = await this.find(tx, principal, access, id);
      const date = dayOf(row.date);
      if (row.status === 'cancelled') throw classCancelled();
      if (date > today()) throw classNotYet();
      const lock = lockOf(access, date, row.attendanceSavedAt !== null);
      if (!lock.canChange) throw attendanceLocked();

      const enrolled = await this.enrolled(tx, row);
      const wanted = new Map(records.map((one) => [one.enrollmentId, one.status]));
      if (wanted.size !== enrolled.length || !enrolled.every(({ id }) => wanted.has(id))) {
        throw wrongStudents();
      }
      const saved = await this.records(tx, row);
      const changed = saved.filter((one) => {
        const status = wanted.get(one.enrollmentId);
        return status !== undefined && status !== one.status;
      });
      if (changed.length > 0 && lock.needsReason) throw changeOneByOne();
      const added = enrolled.filter(({ id }) => !saved.some((one) => one.enrollmentId === id));

      await tx.attendanceRecord.createMany({
        data: added.map(({ id: enrollmentId }) => ({
          tenantId,
          sessionId: id,
          enrollmentId,
          status: wanted.get(enrollmentId)!,
        })),
      });
      for (const { id: recordId, enrollmentId, status: before } of changed) {
        const status = wanted.get(enrollmentId)!;
        await tx.attendanceRecord.updateMany({
          where: { tenantId, id: recordId },
          data: { status },
        });
        const old = { status: before };
        await this.audit.record(tx, principal, 'attendance.correct', recordId, { status }, old);
      }
      if (added.length > 0) {
        const count = (which: AttendanceStatus) =>
          added.filter((one) => wanted.get(one.id) === which).length;
        await this.audit.record(tx, principal, 'class_session.attendance', id, {
          present: count('present'),
          absent: count('absent'),
          late: count('late'),
          leave: count('leave'),
        });
      }
      const taughtById = row.substituteId ?? row.teacherId;
      const first = { attendanceSavedAt: new Date(), taughtById };
      const now = row.attendanceSavedAt
        ? row
        : await tx.classSession.update({ where: { tenantId_id: { tenantId, id } }, data: first });
      // Nobody needs an alert about a class of last week.
      if (!lock.locked) await this.alertAbsent(tx, now);
      return this.shown(tx, access, now);
    });
  }

  detail(principal: Principal, access: RequestAccess, id: string): Promise<AttendanceDetail> {
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const { record, row } = await this.findRecord(tx, principal, access, id);
      return this.history(tx, access, record, row);
    });
  }

  /** The teacher until the end of the next day. After that an admin, who says why. */
  correct(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { status, reason }: CorrectAttendance,
  ): Promise<AttendanceDetail> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const { sessionId } = (await this.findRecord(tx, principal, access, id)).record;
      await lockClass(tx, sessionId);
      const { record, row } = await this.findRecord(tx, principal, access, id);
      const lock = lockOf(access, dayOf(row.date), true);
      if (!lock.canChange) throw attendanceLocked();
      if (lock.needsReason && !reason) throw reasonNeeded();
      if (status === record.status) return this.history(tx, access, record, row);

      const old = { status: record.status };
      await tx.attendanceRecord.updateMany({ where: { tenantId, id }, data: { status } });
      await this.audit.record(tx, principal, 'attendance.correct', id, { status }, old, reason);
      if (!lock.locked) await this.alertAbsent(tx, row);
      const after = await this.findRecord(tx, principal, access, id);
      return this.history(tx, access, after.record, row);
    });
  }

  private async findRecord(
    tx: Transaction,
    principal: Principal,
    access: RequestAccess,
    id: string,
  ) {
    const { tenantId } = principal;
    const record = await tx.attendanceRecord.findFirst({ where: { tenantId, id } });
    if (!record) throw notFound();
    return { record, row: await this.find(tx, principal, access, record.sessionId) };
  }

  /** The audit log has every change, so there is no second list of them. */
  private async history(
    tx: Transaction,
    access: RequestAccess,
    record: RecordRow,
    row: ClassRow,
  ): Promise<AttendanceDetail> {
    const { tenantId, id } = record;
    const changes = await tx.auditLog.findMany({
      where: { tenantId, recordType: 'attendance', recordId: id, action: 'attendance.correct' },
      orderBy: { id: 'asc' },
    });
    const people = await tx.user.findMany({
      where: { id: { in: changes.flatMap(({ actorUserId }) => actorUserId ?? []) } },
      select: { id: true, name: true },
    });
    const statusOf = (value: unknown) => (value as { status: string }).status;
    return attendanceDetailSchema.parse({
      ...record,
      lock: lockOf(access, dayOf(row.date), true),
      history: changes.map(({ createdAt, actorUserId, oldValue, newValue, reason }) => ({
        at: createdAt.toISOString(),
        by: people.find((one) => one.id === actorUserId)?.name ?? null,
        from: statusOf(oldValue),
        to: statusOf(newValue),
        reason: reason ?? null,
      })),
    });
  }

  private async alertAbsent(tx: Transaction, row: ClassRow): Promise<void> {
    const absent = (await this.records(tx, row)).filter(
      ({ status, alertedAt }) => status === 'absent' && alertedAt === null,
    );
    const { batchId, tenantId } = row;
    const students = await this.students(tx, tenantId, absent);
    const batch = await tx.batch.findFirst({ where: { tenantId, id: batchId } });
    const taught = { tenantId, batchName: batch!.name, date: dayOf(row.date) };
    await this.alerts.send(
      tx,
      taught,
      absent.map(({ id: recordId, enrollmentId }) => {
        const student = students.get(enrollmentId)!;
        return { recordId, studentId: student.id, studentName: student.name };
      }),
    );
  }

  private async find(
    tx: Transaction,
    principal: Principal,
    access: RequestAccess,
    id: string,
  ): Promise<ClassRow> {
    const visible = await visibleClasses(tx, principal, access);
    const row = await tx.classSession.findFirst({ where: { AND: [visible, { id }] } });
    if (!row) throw notFound();
    return row;
  }

  /** Who was in the batch on the day of the class. */
  private enrolled(tx: Transaction, { tenantId, batchId, date }: ClassRow) {
    return tx.enrollment.findMany({
      where: {
        tenantId,
        batchId,
        startedOn: { lte: date },
        OR: [{ endedOn: null }, { endedOn: { gt: date } }],
      },
    });
  }

  private records(tx: Transaction, { tenantId, id }: ClassRow): Promise<RecordRow[]> {
    return tx.attendanceRecord.findMany({ where: { tenantId, sessionId: id } });
  }

  /** The student of each enrolment. */
  private async students(tx: Transaction, tenantId: string, of: { enrollmentId: string }[]) {
    const enrollments = await tx.enrollment.findMany({
      where: { tenantId, id: { in: of.map(({ enrollmentId }) => enrollmentId) } },
    });
    const students = await tx.student.findMany({
      where: { tenantId, id: { in: enrollments.map(({ studentId }) => studentId) } },
    });
    const byId = new Map(students.map((student) => [student.id, student]));
    return new Map(enrollments.map(({ id, studentId }) => [id, byId.get(studentId)!]));
  }

  private async shown(
    tx: Transaction,
    access: RequestAccess,
    row: ClassRow,
  ): Promise<AttendanceSheet> {
    const date = dayOf(row.date);
    const records = await this.records(tx, row);
    // Somebody whose enrolment was changed later keeps the record.
    const ids = new Set([
      ...(await this.enrolled(tx, row)).map(({ id }) => id),
      ...records.map(({ enrollmentId }) => enrollmentId),
    ]);
    const list = [...ids].map((enrollmentId) => ({ enrollmentId }));
    const students = await this.students(tx, row.tenantId, list);
    return attendanceSheetSchema.parse({
      ...row,
      date,
      savedAt: row.attendanceSavedAt?.toISOString() ?? null,
      lock: lockOf(access, date, row.attendanceSavedAt !== null),
      students: list
        .map(({ enrollmentId }) => ({
          enrollmentId,
          student: students.get(enrollmentId)!,
          record: records.find((one) => one.enrollmentId === enrollmentId) ?? null,
        }))
        .sort((a, b) => a.student.name.localeCompare(b.student.name)),
    });
  }
}
