import type { Prisma } from '@ims/db';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { visibleStudents } from '../students/own-students.js';

/** An enrolment of a student whom this person may see. Anything else is not found. */
export async function visibleEnrollment(
  tx: Prisma.TransactionClient,
  principal: Principal,
  access: RequestAccess,
  id: string,
) {
  const { tenantId } = principal;
  const enrollment = await tx.enrollment.findFirst({ where: { tenantId, id } });
  if (!enrollment) throw notFound();
  const visible = await visibleStudents(tx, principal, access);
  const student = await tx.student.findFirst({
    where: { AND: [visible, { id: enrollment.studentId }] },
  });
  if (!student) throw notFound();
  return { enrollment, student };
}
