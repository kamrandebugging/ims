import { expect } from 'vitest';
import type { Prisma } from '../../src/index.js';
import { createBranch, createInstitute, createUser } from './institute.js';

/** An institute with one student in one batch. */
export async function classroom(tx: Prisma.TransactionClient, tenantId: string) {
  await createInstitute(tx, tenantId);
  const { id: branchId } = await createBranch(tx, tenantId);
  const { id: userId } = await createUser(tx);
  const { id: courseId } = await tx.course.create({ data: { tenantId, name: 'Physics' } });
  const dates = { startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31') };
  const session = await tx.academicSession.create({ data: { tenantId, name: 'Now', ...dates } });
  const batch = await tx.batch.create({
    data: {
      tenantId,
      branchId,
      courseId,
      academicSessionId: session.id,
      kind: 'batch',
      name: 'Morning',
      capacity: 30,
    },
  });
  const student = await tx.student.create({
    data: { tenantId, branchId, studentNo: 'A-1', name: 'Ali', dateOfBirth: dates.startDate },
  });
  const enrollment = await tx.enrollment.create({
    data: { tenantId, studentId: student.id, batchId: batch.id, startedOn: dates.startDate },
  });
  return {
    tenantId,
    branchId,
    userId,
    courseId,
    sessionId: session.id,
    batchId: batch.id,
    studentId: student.id,
    enrollmentId: enrollment.id,
  };
}
/** Each refused statement in its own savepoint, so that the transaction goes on. */
export async function refused(tx: Prisma.TransactionClient, statement: string, why: RegExp) {
  await tx.$executeRawUnsafe('SAVEPOINT attempt');
  await expect(tx.$executeRawUnsafe(statement)).rejects.toThrow(why);
  await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT attempt');
}
export type Classroom = Awaited<ReturnType<typeof classroom>>;
