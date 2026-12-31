import type { Prisma } from './generated/prisma/client.js';

type Transaction = Prisma.TransactionClient;

export interface NewGuardian {
  name: string;
  /** As stored: +92... */
  phone: string;
  email: string | null;
  relation: string;
  whatsappConsentedAt: Date | null;
}

export type NewStudent = Omit<
  Prisma.StudentUncheckedCreateInput,
  'id' | 'tenantId' | 'studentNo' | 'guardians' | 'enrollments'
>;

/**
 * Adds a student with a guardian: the one way for an approval, the office and an import.
 * Take the number from nextStudentNo first. Its lock lets one new student in at a time.
 */
export async function admitStudent(
  tx: Transaction,
  tenantId: string,
  studentNo: string,
  data: NewStudent,
  guardian: NewGuardian,
) {
  const student = await tx.student.create({ data: { ...data, tenantId, studentNo } });
  const guardianId = await reuseGuardian(tx, tenantId, guardian);
  await tx.studentGuardian.create({
    data: {
      tenantId,
      studentId: student.id,
      guardianId,
      relation: guardian.relation,
      isMain: true,
    },
  });
  return { student, guardianId };
}

/** A parent with the same phone number and name already has a child here. */
export async function reuseGuardian(
  tx: Transaction,
  tenantId: string,
  { name, phone, email, whatsappConsentedAt }: NewGuardian,
): Promise<string> {
  const known = await tx.guardian.findFirst({
    where: { tenantId, phone, name: { equals: name, mode: 'insensitive' } },
  });
  if (!known) {
    const data = { tenantId, name, phone, email, whatsappConsentedAt };
    return (await tx.guardian.create({ data })).id;
  }
  // The newest answer counts, and "no" on this form does not take back an earlier "yes".
  if (whatsappConsentedAt) {
    await tx.guardian.update({
      where: { tenantId_id: { tenantId, id: known.id } },
      data: { whatsappConsentedAt },
    });
  }
  return known.id;
}
