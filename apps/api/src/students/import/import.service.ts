import { Inject, Injectable } from '@nestjs/common';
import type { ImportCheck, ImportData, ImportRequest, JobStarted } from '@ims/contracts';
import {
  addOutboxEvent,
  lockInstitute,
  type Prisma,
  PrismaClient,
  recordAudit,
  withInstitute,
} from '@ims/db';
import { LogContext } from '@ims/server';
import { assertInBranch, canSee } from '../../access/branch-scope.js';
import { storedIdentity } from '../../admissions/identity.js';
import { assertOpenBranch } from '../../admissions/new-application.js';
import { notFound } from '../../auth/errors.js';
import { Keys } from '../../auth/keys.js';
import { notUploaded } from '../../files/errors.js';
import { FilesService } from '../../files/files.service.js';
import type { Principal, RequestAccess } from '../../session/principal.js';
import {
  checkFields,
  type CheckedRow,
  findBatches,
  type GoodRow,
  type KnownBatch,
  type KnownStudent,
  markDuplicates,
} from './check-rows.js';
import { answersNeeded, importNotFinished, nothingToImport } from './errors.js';
import { type ListedStudent, readRows } from './workbook.js';

type Transaction = Prisma.TransactionClient;

const day = (date: Date) => date.toISOString().slice(0, 10);

@Injectable()
export class ImportService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(Keys) private readonly keys: Keys,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  /** Says what an import of this file would do. Saves nothing. */
  async check(
    principal: Principal,
    access: RequestAccess,
    request: ImportRequest,
  ): Promise<ImportCheck> {
    const rows = await this.checkedRows(principal, access, request);
    const count = (which: (row: CheckedRow) => boolean) => rows.filter(which).length;
    return {
      rows: rows.length,
      ready: count(({ good }) => good !== null),
      invalid: count(({ good, duplicate, doubtful }) => !good && !duplicate && !doubtful),
      duplicates: count(({ duplicate }) => duplicate),
      doubtful: count(({ doubtful }) => doubtful),
      problems: rows.flatMap(({ problems }) => problems),
    };
  }

  /**
   * Starts the import and answers at once. The good rows are saved for the worker, so the
   * file with its identity numbers is not needed any more. The same file starts one job.
   */
  async start(
    principal: Principal,
    access: RequestAccess,
    request: ImportRequest,
  ): Promise<JobStarted> {
    const { tenantId, userId } = principal;
    const { fileId, branchId } = request;
    const known = await withInstitute(this.db, tenantId, (tx) =>
      this.startedBefore(tx, tenantId, access, fileId),
    );
    if (known) return known;

    const rows = await this.checkedRows(principal, access, request);
    if (rows.some(({ doubtful }) => doubtful)) throw answersNeeded();
    const ready = rows.filter(({ good }) => good !== null).length;
    if (ready === 0) throw nothingToImport();
    const work = async (tx: Transaction): Promise<JobStarted> => {
      await lockInstitute(tx, tenantId);
      // The second of two taps waits here, and then finds the first.
      const first = await this.startedBefore(tx, tenantId, access, fileId);
      if (first) return first;
      const { id: jobId } = await tx.job.create({
        data: {
          tenantId,
          kind: 'student.import',
          branchId,
          fileId,
          total: ready,
          createdBy: userId,
        },
      });
      await tx.importRow.createMany({
        data: rows.map(({ row, good, duplicate, problems }) => ({
          tenantId,
          jobId,
          row,
          status: good ? 'waiting' : duplicate ? 'skipped' : 'invalid',
          problems,
          ...(good && { data: this.saved(good) }),
        })),
      });
      await tx.file.updateMany({ where: { tenantId, id: fileId }, data: { status: 'removed' } });
      await this.queue(tx, tenantId, jobId);
      await recordAudit(tx, {
        tenantId,
        actor: { type: 'user', userId },
        action: 'student.import',
        recordType: 'job',
        recordId: jobId,
        after: { branchId, rows: rows.length, ready },
        requestId: this.logs.requestId(),
      });
      return { jobId };
    };
    const started = await withInstitute(this.db, tenantId, work, { timeout: 30_000 });
    await this.files.removeUpload(tenantId, fileId);
    return started;
  }

  /** The students that an import added, with their numbers, in the order of the file. */
  async added(
    { tenantId, userId }: Principal,
    access: RequestAccess,
    jobId: string,
  ): Promise<ListedStudent[]> {
    return withInstitute(this.db, tenantId, async (tx) => {
      const job = await tx.job.findFirst({ where: { tenantId, id: jobId } });
      if (job?.kind !== 'student.import') throw notFound();
      if (!job.branchId || !canSee(access, job.branchId)) throw notFound();
      if (job.status !== 'done' && job.status !== 'failed') throw importNotFinished();
      const imported = await tx.importRow.findMany({
        where: { tenantId, jobId, status: 'imported' },
        select: { row: true, studentId: true },
      });
      const ids = imported.sort((a, b) => a.row - b.row).map(({ studentId }) => studentId!);
      const which = { tenantId, studentId: { in: ids } };
      const students = await tx.student.findMany({ where: { tenantId, id: { in: ids } } });
      const links = await tx.studentGuardian.findMany({ where: { ...which, isMain: true } });
      const guardians = await tx.guardian.findMany({
        where: { tenantId, id: { in: links.map(({ guardianId }) => guardianId) } },
      });
      const enrolled = await tx.enrollment.findMany({ where: { ...which, status: 'active' } });
      const batches = await tx.batch.findMany({
        where: { tenantId, id: { in: enrolled.map(({ batchId }) => batchId) } },
      });
      const courses = await tx.course.findMany({
        where: { tenantId, id: { in: batches.map(({ courseId }) => courseId) } },
      });
      await recordAudit(tx, {
        tenantId,
        actor: { type: 'user', userId },
        action: 'student.import_list',
        recordType: 'job',
        recordId: jobId,
        after: { students: ids.length },
        requestId: this.logs.requestId(),
      });
      const named = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
      const [student, guardian, batch, course] = [
        named(students),
        named(guardians),
        named(batches),
        named(courses),
      ];
      const linkOf = new Map(links.map((link) => [link.studentId, link]));
      const batchOf = new Map(enrolled.map((one) => [one.studentId, batch.get(one.batchId)!]));
      // A student who was removed after the import is not in the list.
      return ids.flatMap((id) => {
        const [one, link, its] = [student.get(id), linkOf.get(id), batchOf.get(id)];
        if (!one || one.deletedAt || !link) return [];
        const parent = guardian.get(link.guardianId)!;
        return {
          admission_number: one.studentNo,
          student_name: one.name,
          date_of_birth: day(one.dateOfBirth).split('-').reverse().join('/'),
          gender: one.gender,
          guardian_name: parent.name,
          relation: link.relation,
          guardian_phone: parent.phone,
          guardian_email: parent.email,
          address: one.address,
          course: its && course.get(its.courseId)!.name,
          batch: its?.name,
        };
      });
    });
  }

  /** A job that failed goes on where it stopped. */
  private async startedBefore(
    tx: Transaction,
    tenantId: string,
    access: RequestAccess,
    fileId: string,
  ): Promise<JobStarted | null> {
    const job = await tx.job.findFirst({ where: { tenantId, fileId } });
    if (!job) return null;
    if (!job.branchId || !canSee(access, job.branchId)) throw notFound();
    if (job.status === 'failed') {
      await tx.job.updateMany({ where: { tenantId, id: job.id }, data: { status: 'waiting' } });
      await this.queue(tx, tenantId, job.id);
    }
    return { jobId: job.id };
  }

  private queue(tx: Transaction, tenantId: string, jobId: string) {
    const type = 'student.import';
    return addOutboxEvent(tx, { queue: 'documents', type, tenantId, payload: { jobId } });
  }

  private saved(good: GoodRow): ImportData {
    return {
      student: {
        name: good.studentName,
        dateOfBirth: good.dateOfBirth,
        gender: good.gender ?? null,
        address: good.address ?? null,
        ...storedIdentity(this.keys.identity, good.identityNumber),
      },
      guardian: {
        name: good.guardianName,
        relation: good.relation,
        phone: good.guardianPhone,
        email: good.guardianEmail?.toLowerCase() ?? null,
      },
      batchId: good.batchId ?? null,
      ...(good.otherChild && { otherChild: true }),
    };
  }

  private async checkedRows(
    { tenantId }: Principal,
    access: RequestAccess,
    { fileId, branchId, answers = [] }: ImportRequest,
  ): Promise<CheckedRow[]> {
    const collectIdentity = await withInstitute(this.db, tenantId, async (tx) => {
      assertInBranch(access, { branchId });
      await assertOpenBranch(tx, tenantId, branchId);
      const settings = await tx.tenantSettings.findUnique({ where: { tenantId } });
      return settings?.collectIdentity === true;
    });
    const file = await this.files.readImport(tenantId, fileId);
    if (!file) throw notUploaded();
    const { headings, rows } = await readRows(file);
    const checked = checkFields(headings, rows, collectIdentity);

    const hashOf = (number: string) =>
      storedIdentity(this.keys.identity, number).identityHash as string;
    await withInstitute(this.db, tenantId, async (tx) => {
      const known = await this.knownStudents(tx, tenantId, access, checked, hashOf);
      const said = new Map(answers.map(({ row, sameChild }) => [row, sameChild]));
      markDuplicates(checked, known, hashOf, said);
      findBatches(checked, await this.openBatches(tx, tenantId, branchId));
    });
    return checked;
  }

  private async knownStudents(
    tx: Transaction,
    tenantId: string,
    access: RequestAccess,
    rows: CheckedRow[],
    hashOf: (identityNumber: string) => string,
  ): Promise<KnownStudent[]> {
    const good = rows.flatMap((row) => row.good ?? []);
    const births = [...new Set(good.map(({ dateOfBirth }) => dateOfBirth))];
    const hashes = good.flatMap(({ identityNumber }) =>
      identityNumber ? hashOf(identityNumber) : [],
    );
    const students = await tx.student.findMany({
      where: {
        tenantId,
        deletedAt: null,
        OR: [
          { dateOfBirth: { in: births.map((birth) => new Date(birth)) } },
          { identityHash: { in: hashes } },
          { studentNo: { in: rows.flatMap(({ admissionNumber }) => admissionNumber ?? []) } },
        ],
      },
    });
    const guardians = await tx.guardian.findMany({
      where: { tenantId, phone: { in: good.map(({ guardianPhone }) => guardianPhone) } },
      select: { id: true, phone: true },
    });
    const phoneOf = new Map(guardians.map(({ id, phone }) => [id, phone]));
    const links = await tx.studentGuardian.findMany({
      where: { tenantId, guardianId: { in: [...phoneOf.keys()] } },
      select: { studentId: true, guardianId: true },
    });
    const linksOf = Map.groupBy(links, ({ studentId }) => studentId);
    return students.map(({ id, name, dateOfBirth, identityHash, studentNo, branchId }) => ({
      name,
      dateOfBirth: day(dateOfBirth),
      identityHash,
      studentNo,
      visible: canSee(access, branchId),
      guardianPhones: (linksOf.get(id) ?? []).map(({ guardianId }) => phoneOf.get(guardianId)!),
    }));
  }

  /** Batches of this branch whose session has not ended. */
  private async openBatches(
    tx: Transaction,
    tenantId: string,
    branchId: string,
  ): Promise<KnownBatch[]> {
    const sessions = await tx.academicSession.findMany({
      where: { tenantId, endDate: { gte: new Date(day(new Date())) } },
    });
    const batches = await tx.batch.findMany({
      where: {
        tenantId,
        branchId,
        status: 'active',
        academicSessionId: { in: sessions.map(({ id }) => id) },
      },
    });
    const courses = await tx.course.findMany({
      where: { tenantId, id: { in: batches.map(({ courseId }) => courseId) } },
    });
    const taken = await tx.enrollment.findMany({
      where: { tenantId, batchId: { in: batches.map(({ id }) => id) }, status: 'active' },
      select: { batchId: true },
    });
    return batches.map(({ id, name, capacity, courseId }) => ({
      id,
      name,
      course: courses.find((course) => course.id === courseId)!.name,
      free: capacity - taken.filter(({ batchId }) => batchId === id).length,
    }));
  }
}
