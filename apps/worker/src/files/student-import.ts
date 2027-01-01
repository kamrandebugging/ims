import {
  IMPORT_MESSAGES,
  type ImportData,
  importDataSchema,
  type ImportProblem,
  jobSchema,
  today,
} from '@ims/contracts';
import {
  admitStudent,
  lockInstitute,
  nextStudentNo,
  placesLeft,
  Prisma,
  type PrismaClient,
  recordAudit,
  withInstitute,
} from '@ims/db';
import { type Job, UnrecoverableError } from 'bullmq';
import { z } from 'zod';
import { instituteProcessor } from '../queue/institute-processor.js';

type Transaction = Prisma.TransactionClient;

export const STUDENT_IMPORT = 'student.import';
/** The personal data of a row is not needed after it. */
const NOTHING = Prisma.DbNull;
/** Rows for one transaction. Other work of the institute waits only that long. */
const GROUP = 25;
/** The wait for another import of the institute counts too. */
const LONG = { timeout: 60_000 };

const payloadSchema = z.object({ jobId: z.uuid() });

/**
 * Adds the waiting rows of an import, a group at a time. Each row changes its status in
 * the transaction that adds its student, so a job that runs again skips what is done.
 */
export const studentImportProcessor = (db: PrismaClient) =>
  instituteProcessor(db, async (job) => {
    const { tenantId, payload } = job.data;
    const parsed = payloadSchema.safeParse(payload);
    if (!parsed.success) throw new UnrecoverableError('This job is not known here.');
    const { jobId } = parsed.data;
    await job.run((tx) =>
      tx.job.updateMany({
        where: { tenantId, id: jobId, status: { in: ['waiting', 'failed'] } },
        data: { status: 'running' },
      }),
    );
    while ((await job.run((tx) => importGroup(tx, tenantId, jobId), LONG)) > 0);
  });

/**
 * Tells the person who waits, when no retry is left. The rows that were added stay, and a
 * new start goes on from there.
 */
export async function importGivenUp(
  db: PrismaClient,
  { data, attemptsMade, opts }: Pick<Job, 'data' | 'attemptsMade' | 'opts'>,
  error: Error,
): Promise<void> {
  const job = jobSchema.safeParse(data).data;
  const id = payloadSchema.safeParse(job?.payload).data?.jobId;
  const last = error instanceof UnrecoverableError || attemptsMade >= (opts.attempts ?? 1);
  if (!last || job?.type !== STUDENT_IMPORT || !id) return;
  const { tenantId } = job;
  await withInstitute(db, tenantId, (tx) =>
    tx.job.updateMany({
      where: { tenantId, id, status: { in: ['waiting', 'running'] } },
      data: { status: 'failed' },
    }),
  );
}

/** The number of rows that were worked on. */
export async function importGroup(tx: Transaction, tenantId: string, jobId: string) {
  // Two imports, or two workers with this one, take turns.
  await lockInstitute(tx, tenantId);
  const job = await tx.job.findFirst({ where: { tenantId, id: jobId, status: 'running' } });
  if (!job?.branchId) return 0;
  const rows = await tx.importRow.findMany({
    where: { tenantId, jobId, status: 'waiting' },
    orderBy: { row: 'asc' },
    take: GROUP,
  });
  for (const { row, data } of rows) {
    const result = await importRow(
      tx,
      { tenantId, jobId },
      job.branchId,
      importDataSchema.parse(data),
    );
    await tx.importRow.updateMany({
      where: { tenantId, jobId, row },
      data:
        'studentId' in result
          ? { status: 'imported', studentId: result.studentId, data: NOTHING }
          : { status: 'skipped', problems: [problem(row, result.code)], data: NOTHING },
    });
  }
  const done = job.done + rows.length;
  const finished = rows.length < GROUP;
  await tx.job.updateMany({
    where: { tenantId, id: jobId },
    data: { done, ...(finished && { status: 'done', finishedAt: new Date() }) },
  });
  if (finished) {
    const imported = await tx.importRow.count({ where: { tenantId, jobId, status: 'imported' } });
    await recordAudit(tx, {
      tenantId,
      actor: { type: 'worker' },
      action: 'student.import_done',
      recordType: 'job',
      recordId: jobId,
      after: { imported },
    });
  }
  return finished ? 0 : rows.length;
}

type Reason = 'already_here' | 'maybe_here' | 'batch_full';

/** The check was some time ago, so what can have changed since then is checked again. */
async function importRow(
  tx: Transaction,
  { tenantId, jobId }: { tenantId: string; jobId: string },
  branchId: string,
  { student, guardian, batchId, otherChild }: ImportData,
): Promise<{ studentId: string } | { code: Reason }> {
  const { name, identityHash } = student;
  const dateOfBirth = new Date(student.dateOfBirth);
  const here = await tx.student.findFirst({
    where: {
      tenantId,
      deletedAt: null,
      OR: [
        { dateOfBirth, name: { equals: name, mode: 'insensitive' } },
        ...(identityHash ? [{ identityHash }] : []),
      ],
    },
  });
  if (here) return { code: 'already_here' };
  // Nobody was asked about a student who came after the check.
  const maybe = !otherChild && (await cameFromOutside(tx, tenantId, jobId, guardian, dateOfBirth));
  if (maybe) return { code: 'maybe_here' };
  if (batchId && (await placesLeft(tx, tenantId, batchId)) < 1) return { code: 'batch_full' };

  const studentNo = await nextStudentNo(tx, tenantId);
  const { student: added } = await admitStudent(
    tx,
    tenantId,
    studentNo,
    { ...student, dateOfBirth, branchId },
    { ...guardian, whatsappConsentedAt: null },
  );
  if (batchId) {
    const startedOn = new Date(today());
    await tx.enrollment.create({ data: { tenantId, studentId: added.id, batchId, startedOn } });
  }
  return { studentId: added.id };
}

/**
 * A student with this birth date and guardian phone who is not from this import. Twins in
 * one file are fine. Small steps that use an index: this runs for every row.
 */
async function cameFromOutside(
  tx: Transaction,
  tenantId: string,
  jobId: string,
  { phone }: { phone: string },
  dateOfBirth: Date,
): Promise<boolean> {
  const guardians = await tx.guardian.findMany({
    where: { tenantId, phone },
    select: { id: true },
  });
  if (guardians.length === 0) return false;
  const links = await tx.studentGuardian.findMany({
    where: { tenantId, guardianId: { in: guardians.map(({ id }) => id) } },
    select: { studentId: true },
  });
  const students = await tx.student.findMany({
    where: {
      tenantId,
      id: { in: links.map(({ studentId }) => studentId) },
      dateOfBirth,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (students.length === 0) return false;
  const ids = students.map(({ id }) => id);
  const own = await tx.importRow.count({ where: { tenantId, jobId, studentId: { in: ids } } });
  return own < ids.length;
}

const problem = (row: number, code: Reason): ImportProblem => ({
  row,
  column: code === 'batch_full' ? 'batch' : null,
  ...(code === 'maybe_here' ? { code: 'already_here', reason: code } : { code }),
  message: IMPORT_MESSAGES[code],
});
