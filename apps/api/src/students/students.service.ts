import { Inject, Injectable } from '@nestjs/common';
import {
  type CreateStudent,
  type Student,
  type StudentList,
  type StudentListQuery,
  studentSchema,
  studentSummarySchema,
  type UpdateStudent,
} from '@ims/contracts';
import {
  admitStudent,
  nextStudentNo,
  type Prisma,
  PrismaClient,
  recordAudit,
  withInstitute,
} from '@ims/db';
import { LogContext } from '@ims/server';
import { assertInBranch } from '../access/branch-scope.js';
import { findDuplicates } from '../admissions/duplicates.js';
import { possibleDuplicate } from '../admissions/errors.js';
import { assertOpenBranch, storedPeople } from '../admissions/new-application.js';
import { Keys } from '../auth/keys.js';
import { notFound } from '../auth/errors.js';
import { FilesService } from '../files/files.service.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { studentsIn, visibleStudents } from './own-students.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.StudentGetPayload<object>;

const day = (date: Date) => date.toISOString().slice(0, 10);

@Injectable()
export class StudentsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(Keys) private readonly keys: Keys,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  list(principal: Principal, access: RequestAccess, query: StudentListQuery): Promise<StudentList> {
    const { tenantId } = principal;
    const { limit, cursor, status, search } = query;
    return withInstitute(this.db, tenantId, async (tx) => {
      const where = await visibleStudents(tx, principal, access, query.branch_id);
      const inBatch = query.batch_id && (await studentsIn(tx, tenantId, [query.batch_id]));
      const found = await tx.student.findMany({
        where: {
          ...where,
          ...(status && { status }),
          AND: [
            ...(inBatch ? [{ id: { in: inBatch } }] : []),
            ...(search ? [{ OR: searchIn(search) }] : []),
            ...(cursor ? [{ id: { lt: cursor } }] : []),
          ],
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const page = found.slice(0, limit);
      const enrolled = await this.enrollments(tx, tenantId, page, { status: 'active' });
      const data = page.map((row) =>
        studentSummarySchema.parse({
          ...row,
          batches: enrolled
            .filter(({ studentId }) => studentId === row.id)
            .map(({ batchId, batchName }) => ({ id: batchId, name: batchName })),
        }),
      );
      const hasMore = found.length > limit;
      return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
    });
  }

  /** For somebody who joins without an application. */
  create(
    { tenantId, userId }: Principal,
    access: RequestAccess,
    input: CreateStudent,
  ): Promise<Student> {
    const { student, guardian } = storedPeople(input, this.keys.identity);
    const { branchId, address, duplicateReason } = input;
    return withInstitute(this.db, tenantId, async (tx) => {
      assertInBranch(access, input);
      await assertOpenBranch(tx, tenantId, branchId);
      const studentNo = await nextStudentNo(tx, tenantId);
      const { matches, inOtherBranches } = await findDuplicates(tx, access, {
        tenantId,
        studentName: student.name,
        dateOfBirth: student.dateOfBirth,
        identityHash: student.identityHash ?? null,
        guardianPhone: guardian.phone,
      });
      const duplicates = matches.length + inOtherBranches;
      if (duplicates > 0 && !duplicateReason) throw possibleDuplicate();
      const { student: row } = await admitStudent(
        tx,
        tenantId,
        studentNo,
        { ...student, branchId, address: address ?? null },
        { ...guardian, whatsappConsentedAt: null },
      );
      await this.audit(tx, userId, 'student.create', row, null, {
        studentNo,
        branchId,
        ...(duplicates > 0 && { duplicates, duplicateReason }),
      });
      return this.shown(tx, row, true);
    });
  }

  get(principal: Principal, access: RequestAccess, id: string): Promise<Student> {
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const where = await visibleStudents(tx, principal, access);
      const row = await tx.student.findFirst({ where: { AND: [where, { id }] } });
      if (!row) throw notFound();
      const office = access.permissions.some(({ permission }) => permission === 'student.manage');
      return this.shown(tx, row, office || principal.role === 'parent');
    });
  }

  update(
    { tenantId, userId }: Principal,
    access: RequestAccess,
    id: string,
    change: UpdateStudent,
  ): Promise<Student> {
    return withInstitute(this.db, tenantId, async (tx) => {
      const before = await this.find(tx, tenantId, access, id);
      if (change.branchId && change.branchId !== before.branchId) {
        assertInBranch(access, { branchId: change.branchId });
        await assertOpenBranch(tx, tenantId, change.branchId);
      }
      const { dateOfBirth, ...rest } = change;
      const data = { ...rest, ...(dateOfBirth && { dateOfBirth: new Date(dateOfBirth) }) };
      const old = { ...before };
      const row = await tx.student.update({ where: { tenantId_id: { tenantId, id } }, data });
      const changed = Object.keys(change) as (keyof Row)[];
      const only = (from: Row) => Object.fromEntries(changed.map((field) => [field, from[field]]));
      await this.audit(tx, userId, 'student.update', row, only(old), only(row));
      return this.shown(tx, row, true);
    });
  }

  /** For staff who manage students: in their branches, not removed. */
  private async find(tx: Transaction, tenantId: string, access: RequestAccess, id: string) {
    return assertInBranch(
      access,
      await tx.student.findFirst({ where: { tenantId, id, deletedAt: null } }),
    );
  }

  private async shown(tx: Transaction, row: Row, office: boolean): Promise<Student> {
    const { tenantId, id } = row;
    const links = await tx.studentGuardian.findMany({ where: { tenantId, studentId: id } });
    const guardians = await tx.guardian.findMany({
      where: { tenantId, id: { in: links.map(({ guardianId }) => guardianId) } },
      orderBy: { id: 'asc' },
    });
    const { address, identityLast4, applicationId } = row;
    return studentSchema.parse({
      ...row,
      dateOfBirth: day(row.dateOfBirth),
      guardians: guardians.map((guardian) => ({
        ...guardian,
        relation: links.find(({ guardianId }) => guardianId === guardian.id)!.relation,
      })),
      enrollments: await this.enrollments(tx, tenantId, [row]),
      private: office
        ? {
            address,
            identityLast4,
            documents: applicationId
              ? await this.files.documents(tx, tenantId, { applicationId })
              : [],
          }
        : null,
    });
  }

  private async enrollments(
    tx: Transaction,
    tenantId: string,
    students: Row[],
    more: { status?: string } = {},
  ) {
    const found = await tx.enrollment.findMany({
      where: { tenantId, studentId: { in: students.map(({ id }) => id) }, ...more },
      orderBy: { id: 'asc' },
    });
    const batches = await tx.batch.findMany({
      where: { tenantId, id: { in: found.map(({ batchId }) => batchId) } },
    });
    const courses = await tx.course.findMany({
      where: { tenantId, id: { in: batches.map(({ courseId }) => courseId) } },
    });
    return found.map((enrollment) => {
      const batch = batches.find(({ id }) => id === enrollment.batchId)!;
      return {
        ...enrollment,
        batchName: batch.name,
        courseName: courses.find(({ id }) => id === batch.courseId)!.name,
        startedOn: day(enrollment.startedOn),
        endedOn: enrollment.endedOn && day(enrollment.endedOn),
      };
    });
  }

  private audit(
    tx: Transaction,
    userId: string,
    action: string,
    { tenantId, id }: Row,
    before: Record<string, unknown> | null,
    after: Record<string, unknown>,
  ) {
    return recordAudit(tx, {
      tenantId,
      actor: { type: 'user', userId },
      action,
      recordType: 'student',
      recordId: id,
      ...(before && { before }),
      after,
      requestId: this.logs.requestId(),
    });
  }
}

function searchIn(text: string): Prisma.StudentWhereInput[] {
  const contains = text.replace(/[\\%_]/g, '\\$&');
  return [{ name: { contains, mode: 'insensitive' } }, { studentNo: text.toUpperCase() }];
}
