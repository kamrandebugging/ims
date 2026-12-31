import { Inject, Injectable } from '@nestjs/common';
import {
  type AddDocument,
  type AddGuardian,
  type CreateStudent,
  MAX_STUDENT_DOCUMENTS,
  type Student,
  type StudentList,
  type StudentListQuery,
  studentSchema,
  studentSummarySchema,
  today,
  type UpdateGuardian,
  type UpdateStudent,
} from '@ims/contracts';
import {
  admitStudent,
  lockInstitute,
  nextStudentNo,
  type Prisma,
  PrismaClient,
  recordAudit,
  reuseGuardian,
  withInstitute,
} from '@ims/db';
import { LogContext } from '@ims/server';
import { assertInBranch } from '../access/branch-scope.js';
import { findDuplicates } from '../admissions/duplicates.js';
import { possibleDuplicate } from '../admissions/errors.js';
import { storedIdentity } from '../admissions/identity.js';
import {
  assertMayStoreIdentity,
  assertOpenBranch,
  attachDocuments,
  storedPeople,
} from '../admissions/new-application.js';
import { Keys } from '../auth/keys.js';
import { notFound } from '../auth/errors.js';
import { FilesService } from '../files/files.service.js';
import { storedPhone } from '../institute/phone.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { alreadyLinked, mainGuardian, stillEnrolled, tooManyDocuments } from './errors.js';
import { studentsIn, visibleStudents } from './own-students.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.StudentGetPayload<object>;

const NO_IDENTITY = { identitySealed: null, identityHash: null, identityLast4: null };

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
  create(principal: Principal, access: RequestAccess, input: CreateStudent): Promise<Student> {
    const { tenantId, userId } = principal;
    const { student, guardian } = storedPeople(input, this.keys.identity);
    const { branchId, address, duplicateReason } = input;
    return withInstitute(this.db, tenantId, async (tx) => {
      assertInBranch(access, input);
      await assertOpenBranch(tx, tenantId, branchId);
      await assertMayStoreIdentity(tx, tenantId, input.student.identityNumber);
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
      return this.shown(tx, row, true, await visibleStudents(tx, principal, access));
    });
  }

  get(principal: Principal, access: RequestAccess, id: string): Promise<Student> {
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const where = await visibleStudents(tx, principal, access);
      const row = await tx.student.findFirst({ where: { AND: [where, { id }] } });
      if (!row) throw notFound();
      const office = access.permissions.some(({ permission }) => permission === 'student.manage');
      return this.shown(tx, row, office || principal.role === 'parent', where);
    });
  }

  update(
    principal: Principal,
    access: RequestAccess,
    id: string,
    change: UpdateStudent,
  ): Promise<Student> {
    const { tenantId, userId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const before = await this.find(tx, tenantId, access, id);
      if (change.branchId && change.branchId !== before.branchId) {
        assertInBranch(access, { branchId: change.branchId });
        await assertOpenBranch(tx, tenantId, change.branchId);
        // A transfer to a batch of the other branch moves the student too.
        const where = { tenantId, studentId: id, status: 'active' };
        if (await tx.enrollment.findFirst({ where })) throw stillEnrolled();
      }
      if (change.status === 'left') await this.leaveAll(tx, before);
      await assertMayStoreIdentity(tx, tenantId, change.identityNumber);
      const { dateOfBirth, identityNumber, ...rest } = change;
      const data = {
        ...rest,
        ...(dateOfBirth && { dateOfBirth: new Date(dateOfBirth) }),
        ...(identityNumber && storedIdentity(this.keys.identity, identityNumber)),
        ...(identityNumber === null && NO_IDENTITY),
      };
      const old = { ...before };
      const row = await tx.student.update({ where: { tenantId_id: { tenantId, id } }, data });
      // The audit log gets the last 4 digits, never the number.
      const changed = Object.keys(change).map((field) =>
        field === 'identityNumber' ? 'identityLast4' : field,
      ) as (keyof Row)[];
      const only = (from: Row) => Object.fromEntries(changed.map((field) => [field, from[field]]));
      await this.audit(tx, userId, 'student.update', row, only(old), only(row));
      return this.shown(tx, row, true, await visibleStudents(tx, principal, access));
    });
  }

  /** Somebody who left is in no batch any more. */
  private async leaveAll(tx: Transaction, { tenantId, id: studentId }: Row): Promise<void> {
    const where = { tenantId, studentId, status: 'active' };
    const now = new Date(today());
    for (const { id, startedOn } of await tx.enrollment.findMany({ where })) {
      await tx.enrollment.updateMany({
        where: { tenantId, id },
        data: {
          status: 'left',
          reason: 'The student left the institute.',
          endedOn: startedOn > now ? startedOn : now,
        },
      });
    }
  }

  addGuardian(
    principal: Principal,
    access: RequestAccess,
    id: string,
    input: AddGuardian,
  ): Promise<Student> {
    return this.change(principal, access, id, 'student.guardian_add', async (tx, row) => {
      const { tenantId } = row;
      const { relation, phone, email, name } = input;
      const guardianId = await reuseGuardian(tx, tenantId, {
        name,
        relation,
        phone: storedPhone(phone),
        email: email?.toLowerCase() ?? null,
        whatsappConsentedAt: null,
      });
      const key = { tenantId, studentId: id, guardianId };
      if (await tx.studentGuardian.findFirst({ where: key })) throw alreadyLinked();
      await tx.studentGuardian.create({ data: { ...key, relation } });
      return { guardianId, relation };
    });
  }

  updateGuardian(
    principal: Principal,
    access: RequestAccess,
    id: string,
    guardianId: string,
    { relation, isMain, phone, email, name }: UpdateGuardian,
  ): Promise<Student> {
    return this.change(principal, access, id, 'student.guardian_update', async (tx, row) => {
      const { tenantId } = row;
      const links = { tenantId, studentId: id };
      const link = { ...links, guardianId };
      if (!(await tx.studentGuardian.findFirst({ where: link }))) throw notFound();
      if (isMain) await tx.studentGuardian.updateMany({ where: links, data: { isMain: false } });
      if (isMain || relation) {
        await tx.studentGuardian.updateMany({
          where: link,
          data: { ...(isMain && { isMain }), ...(relation && { relation }) },
        });
      }
      const contact = {
        ...(name && { name }),
        ...(phone && { phone: storedPhone(phone) }),
        ...(email !== undefined && { email: email?.toLowerCase() ?? null }),
      };
      if (Object.keys(contact).length > 0) {
        await tx.guardian.updateMany({ where: { tenantId, id: guardianId }, data: contact });
      }
      return { guardianId, ...contact, ...(relation && { relation }), ...(isMain && { isMain }) };
    });
  }

  /** Only the link ends. The guardian may have other children here. */
  removeGuardian(
    principal: Principal,
    access: RequestAccess,
    id: string,
    guardianId: string,
  ): Promise<Student> {
    return this.change(principal, access, id, 'student.guardian_remove', async (tx, row) => {
      const link = { tenantId: row.tenantId, studentId: id, guardianId };
      const found = await tx.studentGuardian.findFirst({ where: link });
      if (!found) throw notFound();
      if (found.isMain) throw mainGuardian();
      await tx.studentGuardian.deleteMany({ where: link });
      return { guardianId };
    });
  }

  addDocument(
    principal: Principal,
    access: RequestAccess,
    id: string,
    document: AddDocument,
  ): Promise<Student> {
    return this.change(principal, access, id, 'student.document_add', async (tx, row) => {
      const where = { tenantId: row.tenantId, studentId: id };
      const documents = await tx.document.findMany({ where });
      if (documents.length >= MAX_STUDENT_DOCUMENTS) throw tooManyDocuments();
      await attachDocuments(tx, row.tenantId, { studentId: id }, [document]);
      return { ...document };
    });
  }

  /** A change to the family or papers of a student, one at a time for an institute. */
  private change(
    principal: Principal,
    access: RequestAccess,
    id: string,
    action: string,
    work: (tx: Transaction, row: Row) => Promise<Record<string, unknown>>,
  ): Promise<Student> {
    const { tenantId, userId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      await lockInstitute(tx, tenantId);
      const row = await this.find(tx, tenantId, access, id);
      await this.audit(tx, userId, action, row, null, await work(tx, row));
      return this.shown(tx, row, true, await visibleStudents(tx, principal, access));
    });
  }

  /** For staff who manage students: in their branches, not removed. */
  private async find(tx: Transaction, tenantId: string, access: RequestAccess, id: string) {
    return assertInBranch(
      access,
      await tx.student.findFirst({ where: { tenantId, id, deletedAt: null } }),
    );
  }

  private async shown(
    tx: Transaction,
    row: Row,
    office: boolean,
    visible: Prisma.StudentWhereInput,
  ): Promise<Student> {
    const { tenantId, id } = row;
    const links = await tx.studentGuardian.findMany({ where: { tenantId, studentId: id } });
    const guardians = await tx.guardian.findMany({
      where: { tenantId, id: { in: links.map(({ guardianId }) => guardianId) } },
      orderBy: { id: 'asc' },
    });
    const family = await tx.studentGuardian.findMany({
      where: { tenantId, guardianId: { in: guardians.map((guardian) => guardian.id) } },
    });
    const others = family.map(({ studentId }) => studentId).filter((other) => other !== id);
    const siblings = await tx.student.findMany({
      where: { AND: [visible, { id: { in: others } }] },
      orderBy: { id: 'asc' },
    });
    const { address, identityLast4 } = row;
    return studentSchema.parse({
      ...row,
      dateOfBirth: day(row.dateOfBirth),
      guardians: guardians.map((guardian) => {
        const { relation, isMain } = links.find(({ guardianId }) => guardianId === guardian.id)!;
        return { ...guardian, relation, isMain };
      }),
      siblings,
      enrollments: await this.enrollments(tx, tenantId, [row]),
      private: office
        ? {
            address,
            identityLast4,
            documents: await this.files.documents(tx, tenantId, { studentId: id }),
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
