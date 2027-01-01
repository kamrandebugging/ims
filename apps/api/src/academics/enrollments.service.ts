import { Inject, Injectable } from '@nestjs/common';
import {
  dayOf,
  type Enroll,
  type Enrollment,
  type EnrollmentList,
  type EnrollmentListQuery,
  enrollmentSchema,
  type LeaveBatch,
  today,
  type Transfer,
} from '@ims/contracts';
import { moveDiscounts, placesLeft, type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { assertInBranch } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { AuditTrail } from './audit-trail.js';
import {
  alreadyEnrolled,
  batchClosed,
  batchFull,
  notActive,
  otherBranch,
  studentLeft,
  wrongDay,
} from './errors.js';
import { visibleBatches } from './visible-batches.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.EnrollmentGetPayload<object>;
type BatchRow = Prisma.BatchGetPayload<object>;
type StudentRow = Prisma.StudentGetPayload<object>;

const later = (one: string, two: string) => (one > two ? one : two);

@Injectable()
export class EnrollmentsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** For the class list of a teacher too. */
  list(
    principal: Principal,
    access: RequestAccess,
    batchId: string,
    { status }: EnrollmentListQuery,
  ): Promise<EnrollmentList> {
    const { tenantId, role } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const visible = await visibleBatches(tx, principal, access);
      const batch = await tx.batch.findFirst({ where: { AND: [visible, { id: batchId }] } });
      // A parent sees the batch of the child, but not the other children.
      if (!batch || role === 'parent' || role === 'student') throw notFound();
      const rows = await tx.enrollment.findMany({
        where: { tenantId, batchId, ...(status === 'active' && { status }) },
        orderBy: { id: 'asc' },
      });
      const students = await tx.student.findMany({
        where: { tenantId, id: { in: rows.map(({ studentId }) => studentId) } },
      });
      const data = rows.map((row) =>
        shown(
          row,
          students.find(({ id }) => id === row.studentId)!,
        ),
      );
      return { data: data.sort((a, b) => a.student.name.localeCompare(b.student.name)) };
    });
  }

  enroll(
    principal: Principal,
    access: RequestAccess,
    batchId: string,
    { studentId, startedOn }: Enroll,
  ): Promise<Enrollment> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const batch = await this.openBatch(tx, tenantId, access, batchId);
      const student = await this.student(tx, tenantId, access, studentId);
      if (student.branchId !== batch.branchId) throw otherBranch();
      const first = startedOn ?? later(today(), batch.firstDay);
      if (first < batch.firstDay || first > batch.lastDay) throw wrongDay();
      const row = await this.join(tx, batch, student, first);
      await this.audit.record(tx, principal, 'enrollment.create', row.id, {
        studentId,
        batchId,
        startedOn: first,
      });
      return shown(row, student);
    });
  }

  /**
   * Closes this enrolment and opens another. Attendance and invoices stay with the old one,
   * and the discounts go on with the student.
   */
  transfer(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { batchId, date, reason }: Transfer,
  ): Promise<Enrollment> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const old = await this.active(tx, tenantId, access, id);
      const batch = await this.openBatch(tx, tenantId, access, batchId);
      const student = await this.student(tx, tenantId, access, old.studentId);
      if (batch.branchId !== student.branchId) {
        const others = await tx.enrollment.count({
          where: { tenantId, studentId: student.id, status: 'active' },
        });
        // The other batches of the student would stay behind in the old branch.
        if (others > 1) throw otherBranch();
      }
      const day = await this.end(tx, old, 'transferred', reason, date);
      if (day < batch.firstDay || day > batch.lastDay) throw wrongDay();
      const row = await this.join(tx, batch, student, day, id);
      const discounts = await moveDiscounts(tx, tenantId, {
        from: id,
        to: { id: row.id, branchId: batch.branchId },
        day,
        movedBy: principal.userId,
      });
      if (batch.branchId !== student.branchId) {
        const { branchId } = batch;
        await tx.student.updateMany({ where: { tenantId, id: student.id }, data: { branchId } });
      }
      const after = {
        studentId: student.id,
        batchId,
        enrollmentId: row.id,
        date: day,
        reason,
        ...(discounts.length > 0 && { discounts }),
      };
      const before = { batchId: old.batchId };
      await this.audit.record(tx, principal, 'enrollment.transfer', id, after, before);
      return shown(row, student);
    });
  }

  leave(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { date, reason }: LeaveBatch,
  ): Promise<Enrollment> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const old = await this.active(tx, tenantId, access, id);
      const day = await this.end(tx, old, 'left', reason, date);
      await this.audit.record(tx, principal, 'enrollment.leave', id, { date: day, reason });
      const row = await tx.enrollment.findFirst({ where: { tenantId, id } });
      const student = await tx.student.findFirst({ where: { tenantId, id: old.studentId } });
      return shown(row!, student!);
    });
  }

  /** Takes a place. The batch is locked, so two people never take the last one. */
  private async join(
    tx: Transaction,
    { tenantId, id: batchId }: BatchRow,
    { id: studentId }: StudentRow,
    day: string,
    previousId: string | null = null,
  ): Promise<Row> {
    const free = await placesLeft(tx, tenantId, batchId);
    const where = { tenantId, batchId, studentId, status: 'active' };
    if (await tx.enrollment.findFirst({ where })) throw alreadyEnrolled();
    if (free < 1) throw batchFull();
    const startedOn = new Date(day);
    return tx.enrollment.create({ data: { tenantId, batchId, studentId, startedOn, previousId } });
  }

  private async end(
    tx: Transaction,
    { tenantId, id, startedOn }: Row,
    status: 'transferred' | 'left',
    reason: string,
    date?: string,
  ): Promise<string> {
    const first = dayOf(startedOn);
    const last = later(today(), first);
    const day = date ?? last;
    if (day < first || day > last) throw wrongDay();
    // Of two people who do this at once, the second changes nothing.
    const { count } = await tx.enrollment.updateMany({
      where: { tenantId, id, status: 'active' },
      data: { status, reason, endedOn: new Date(day) },
    });
    if (count === 0) throw notActive();
    return day;
  }

  private async active(tx: Transaction, tenantId: string, access: RequestAccess, id: string) {
    const row = await tx.enrollment.findFirst({ where: { tenantId, id } });
    if (!row) throw notFound();
    assertInBranch(access, await tx.batch.findFirst({ where: { tenantId, id: row.batchId } }));
    if (row.status !== 'active') throw notActive();
    return row;
  }

  private async openBatch(tx: Transaction, tenantId: string, access: RequestAccess, id: string) {
    const batch = assertInBranch(access, await tx.batch.findFirst({ where: { tenantId, id } }));
    const session = await tx.academicSession.findFirst({
      where: { tenantId, id: batch.academicSessionId },
    });
    const [firstDay, lastDay] = [dayOf(session!.startDate), dayOf(session!.endDate)];
    if (batch.status !== 'active' || lastDay < today()) throw batchClosed();
    return { ...batch, firstDay, lastDay };
  }

  private async student(tx: Transaction, tenantId: string, access: RequestAccess, id: string) {
    const student = assertInBranch(
      access,
      await tx.student.findFirst({ where: { tenantId, id, deletedAt: null } }),
    );
    if (student.status !== 'active') throw studentLeft();
    return student;
  }
}

const shown = (row: Row, student: StudentRow): Enrollment =>
  enrollmentSchema.parse({
    ...row,
    student,
    startedOn: dayOf(row.startedOn),
    endedOn: row.endedOn && dayOf(row.endedOn),
  });
