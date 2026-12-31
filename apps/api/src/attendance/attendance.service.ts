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
import { type Absent, AbsenceAlerts } from './absence-alerts.js';
import { studentsOnLeave } from './approved-leave.js';
import {
  attendanceLocked,
  changeOneByOne,
  classCancelled,
  classNotYet,
  nothingToCorrect,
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
      const away = await this.away(tx, row, enrolled);
      // Somebody who came in spite of the leave stays present.
      const wanted = new Map(
        records.map(({ enrollmentId, status }) => [
          enrollmentId,
          status === 'absent' && away.has(enrollmentId) ? 'leave' : status,
        ]),
      );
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
    { status: asked, reason }: CorrectAttendance,
  ): Promise<AttendanceDetail> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const { sessionId } = (await this.findRecord(tx, principal, access, id)).record;
      await lockClass(tx, sessionId);
      const { record, row } = await this.findRecord(tx, principal, access, id);
      const lock = lockOf(access, dayOf(row.date), true);
      if (!lock.canChange) throw attendanceLocked();
      if (lock.needsReason && !reason) throw reasonNeeded();
      const enrollment = await tx.enrollment.findFirst({
        where: { tenantId, id: record.enrollmentId },
      });
      const away = await this.away(tx, row, [enrollment!]);
      const status = asked === 'absent' && away.size > 0 ? 'leave' : asked;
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
      offerCorrection: offersCorrection(record),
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
      ({ status, alertedAt, correctedAt }) =>
        // After a correction the parent believes that the child was there.
        status === 'absent' && (alertedAt === null || correctedAt !== null),
    );
    await this.alerts.send(tx, await this.taught(tx, row), await this.people(tx, absent));
  }

  /** Tells the parent that the child was there after all. Works once for each alert. */
  sendCorrection(
    principal: Principal,
    access: RequestAccess,
    id: string,
  ): Promise<AttendanceDetail> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const { sessionId } = (await this.findRecord(tx, principal, access, id)).record;
      // The second of two people who press the button waits here.
      await lockClass(tx, sessionId);
      const { record, row } = await this.findRecord(tx, principal, access, id);
      if (!offersCorrection(record)) throw nothingToCorrect();
      const [child] = await this.people(tx, [record]);
      if (!(await this.alerts.sendCorrection(tx, await this.taught(tx, row), child!))) {
        throw nothingToCorrect();
      }
      const correctedAt = new Date();
      await tx.attendanceRecord.updateMany({ where: { tenantId, id }, data: { correctedAt } });
      const { status } = record;
      await this.audit.record(tx, principal, 'attendance.send_correction', id, { status });
      return this.history(tx, access, { ...record, correctedAt }, row);
    });
  }

  private async taught(tx: Transaction, { tenantId, batchId, date }: ClassRow) {
    const batch = await tx.batch.findFirst({ where: { tenantId, id: batchId } });
    return { tenantId, batchName: batch!.name, date: dayOf(date) };
  }

  private async people(tx: Transaction, records: RecordRow[]): Promise<Absent[]> {
    if (records.length === 0) return [];
    const students = await this.students(tx, records[0]!.tenantId, records);
    return records.map(({ id: recordId, enrollmentId }) => {
      const student = students.get(enrollmentId)!;
      return { recordId, studentId: student.id, studentName: student.name };
    });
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

  /** The enrolments of students who have approved leave on the day of the class. */
  private async away(
    tx: Transaction,
    { tenantId, date }: ClassRow,
    of: { id: string; studentId: string }[],
  ): Promise<Set<string>> {
    const students = of.map(({ studentId }) => studentId);
    const onLeave = await studentsOnLeave(tx, tenantId, date, students);
    return new Set(of.filter(({ studentId }) => onLeave.has(studentId)).map(({ id }) => id));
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
    const away = await this.away(
      tx,
      row,
      [...students].map(([id, student]) => ({ id, studentId: student.id })),
    );
    return attendanceSheetSchema.parse({
      ...row,
      date,
      savedAt: row.attendanceSavedAt?.toISOString() ?? null,
      lock: lockOf(access, date, row.attendanceSavedAt !== null),
      students: list
        .map(({ enrollmentId }) => ({
          enrollmentId,
          student: students.get(enrollmentId)!,
          onLeave: away.has(enrollmentId),
          record: shownRecord(records.find((one) => one.enrollmentId === enrollmentId)),
        }))
        .sort((a, b) => a.student.name.localeCompare(b.student.name)),
    });
  }
}

/** The parent was told "absent", the list says "here", and nobody corrected it yet. */
const offersCorrection = ({ status, alertedAt, correctedAt }: RecordRow) =>
  (status === 'present' || status === 'late') && alertedAt !== null && correctedAt === null;

const shownRecord = (record: RecordRow | undefined) =>
  record ? { ...record, offerCorrection: offersCorrection(record) } : null;
