import { CURRENT_CONSENT, type PublicApplication } from '@ims/contracts';
import type { Prisma } from '@ims/db';
import { randomInt } from 'node:crypto';
import { notFound } from '../auth/errors.js';
import { storedPhone } from '../institute/phone.js';
import { consentOutdated, documentNotReady, identityNotCollected } from './errors.js';
import { storedIdentity } from './identity.js';

/** Easy to read aloud: no 0, O, 1, I or L. */
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
/** Random, so that it tells nobody how many applications there are. */
const newReference = () =>
  Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

/** The columns for the student and the guardian of a form. */
export function storedPeople(
  { student, guardian }: Pick<PublicApplication, 'student' | 'guardian'>,
  identityKey: Buffer,
) {
  return {
    student: {
      name: student.name,
      dateOfBirth: new Date(student.dateOfBirth),
      gender: student.gender ?? null,
      ...storedIdentity(identityKey, student.identityNumber),
    },
    guardian: {
      name: guardian.name,
      relation: guardian.relation,
      phone: storedPhone(guardian.phone),
      email: guardian.email?.toLowerCase() ?? null,
    },
  };
}

/** The row for a form, the same for the public form and the office. */
export function storedApplication(form: PublicApplication, identityKey: Buffer) {
  const { branchId, course, address, consent } = form;
  if (consent.version !== CURRENT_CONSENT) throw consentOutdated();
  const now = new Date();
  const { student, guardian } = storedPeople(form, identityKey);
  const { name, ...restOfStudent } = student;
  return {
    branchId,
    course,
    reference: newReference(),
    studentName: name,
    ...restOfStudent,
    guardianName: guardian.name,
    guardianRelation: guardian.relation,
    guardianPhone: guardian.phone,
    guardianEmail: guardian.email,
    address: address ?? null,
    consentVersion: consent.version,
    consentLanguage: consent.language,
    consentedAt: now,
    whatsappConsentedAt: consent.whatsapp ? now : null,
  };
}

/** A number that nobody needs is not stored at all. */
export async function assertMayStoreIdentity(
  tx: Prisma.TransactionClient,
  tenantId: string,
  identityNumber: string | null | undefined,
): Promise<void> {
  if (!identityNumber) return;
  const settings = await tx.tenantSettings.findUnique({ where: { tenantId } });
  if (!settings?.collectIdentity) throw identityNotCollected();
}

/** Nobody applies to a branch that is closed. */
export async function assertOpenBranch(
  tx: Prisma.TransactionClient,
  tenantId: string,
  id: string,
): Promise<void> {
  const found = await tx.branch.findFirst({ where: { tenantId, id, status: 'active' } });
  if (!found) throw notFound();
}

/** Takes the checked files. Each can be used once. */
export async function attachDocuments(
  tx: Prisma.TransactionClient,
  tenantId: string,
  owner: { applicationId: string } | { studentId: string },
  documents: PublicApplication['documents'],
): Promise<void> {
  for (const { fileId, kind } of documents) {
    const { count } = await tx.file.updateMany({
      where: { tenantId, id: fileId, purpose: 'application_document', status: 'ready' },
      data: { status: 'linked' },
    });
    if (count !== 1) throw documentNotReady();
    await tx.document.create({ data: { ...owner, tenantId, fileId, kind } });
  }
}
