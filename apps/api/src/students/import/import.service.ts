import { Inject, Injectable } from '@nestjs/common';
import type { ImportCheck, ImportRequest } from '@ims/contracts';
import { type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { assertInBranch, canSee } from '../../access/branch-scope.js';
import { storedIdentity } from '../../admissions/identity.js';
import { assertOpenBranch } from '../../admissions/new-application.js';
import { Keys } from '../../auth/keys.js';
import { notUploaded } from '../../files/errors.js';
import { FilesService } from '../../files/files.service.js';
import type { Principal, RequestAccess } from '../../session/principal.js';
import {
  checkFields,
  type CheckedRow,
  findBatches,
  type KnownBatch,
  type KnownStudent,
  markDuplicates,
} from './check-rows.js';
import { readRows } from './workbook.js';

type Transaction = Prisma.TransactionClient;

const day = (date: Date) => date.toISOString().slice(0, 10);

@Injectable()
export class ImportService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(Keys) private readonly keys: Keys,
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
      invalid: count(({ good, duplicate }) => good === null && !duplicate),
      duplicates: count(({ duplicate }) => duplicate),
      problems: rows.flatMap(({ problems }) => problems),
    };
  }

  private async checkedRows(
    { tenantId }: Principal,
    access: RequestAccess,
    { fileId, branchId }: ImportRequest,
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
      markDuplicates(checked, known, hashOf);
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
        ],
      },
    });
    return students.map(({ name, dateOfBirth, identityHash, studentNo, branchId }) => ({
      name,
      dateOfBirth: day(dateOfBirth),
      identityHash,
      studentNo: canSee(access, branchId) ? studentNo : null,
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
