import type { PossibleDuplicate } from '@ims/contracts';
import type { Prisma } from '@ims/db';
import { type BranchAccess, canSee } from '../access/branch-scope.js';
import { similarNames } from './names.js';

type Transaction = Prisma.TransactionClient;
/** Who is compared: an application, or somebody whom the office adds directly. */
export interface Newcomer {
  id?: string;
  tenantId: string;
  studentName: string;
  dateOfBirth: Date;
  identityHash: string | null;
  guardianPhone: string;
}

interface Person extends Omit<PossibleDuplicate, 'reasons' | 'dateOfBirth'> {
  dateOfBirth: Date;
  identityHash: string | null;
}

/**
 * Students and other new applications that may be the same child. Only a hint: nothing is
 * ever merged. Matches in branches that the person does not see are only counted.
 */
export async function findDuplicates(
  tx: Transaction,
  access: BranchAccess,
  application: Newcomer,
): Promise<{ matches: PossibleDuplicate[]; inOtherBranches: number }> {
  const people = [
    ...(await studentsLike(tx, application)),
    ...(await applicationsLike(tx, application)),
  ];
  const found = people.flatMap(({ identityHash, ...person }) => {
    const reasons = whatIsTheSame(application, { identityHash, ...person });
    const dateOfBirth = person.dateOfBirth.toISOString().slice(0, 10);
    return reasons.length > 0 ? [{ ...person, dateOfBirth, reasons }] : [];
  });
  const matches = found.filter(({ branchId }) => canSee(access, branchId));
  return { matches, inOtherBranches: found.length - matches.length };
}

function whatIsTheSame(application: Newcomer, person: Person): PossibleDuplicate['reasons'] {
  const name = similarNames(application.studentName, person.name);
  const birth = application.dateOfBirth.getTime() === person.dateOfBirth.getTime();
  const phone = person.guardians.some((one) => one.phone === application.guardianPhone);
  const identity =
    application.identityHash !== null && application.identityHash === person.identityHash;
  return [
    ...(identity ? ['identity_number' as const] : []),
    ...(name && birth ? ['name_and_birth_date' as const] : []),
    ...(name && phone ? ['name_and_guardian_phone' as const] : []),
    // Also a name in another script, or twins. The office sees which.
    ...(!name && birth && phone ? ['birth_date_and_guardian_phone' as const] : []),
  ];
}

async function studentsLike(tx: Transaction, application: Newcomer): Promise<Person[]> {
  const { tenantId, dateOfBirth, identityHash, guardianPhone: phone } = application;
  const parents = await tx.guardian.findMany({ where: { tenantId, phone } });
  const children = await tx.studentGuardian.findMany({
    where: { tenantId, guardianId: { in: parents.map(({ id }) => id) } },
  });
  const students = await tx.student.findMany({
    where: {
      tenantId,
      deletedAt: null,
      OR: [
        { dateOfBirth },
        { id: { in: children.map(({ studentId }) => studentId) } },
        ...(identityHash ? [{ identityHash }] : []),
      ],
    },
    orderBy: { id: 'asc' },
  });

  const links = await tx.studentGuardian.findMany({
    where: { tenantId, studentId: { in: students.map(({ id }) => id) } },
  });
  const guardians = await tx.guardian.findMany({
    where: { tenantId, id: { in: links.map(({ guardianId }) => guardianId) } },
  });
  return students.map((student) => {
    const own = links.filter((link) => link.studentId === student.id);
    return {
      kind: 'student',
      id: student.id,
      number: student.studentNo,
      branchId: student.branchId,
      name: student.name,
      dateOfBirth: student.dateOfBirth,
      identityHash: student.identityHash,
      guardians: guardians
        .filter(({ id }) => own.some(({ guardianId }) => guardianId === id))
        .map(({ name, phone }) => ({ name, phone })),
    };
  });
}

/** An approved application is a student by now, and a rejected one does not count. */
async function applicationsLike(tx: Transaction, application: Newcomer): Promise<Person[]> {
  const { tenantId, dateOfBirth, identityHash, guardianPhone } = application;
  const others = await tx.application.findMany({
    where: {
      tenantId,
      status: 'new',
      OR: [{ dateOfBirth }, { guardianPhone }, ...(identityHash ? [{ identityHash }] : [])],
    },
    orderBy: { id: 'asc' },
  });
  return others
    .filter(({ id }) => id !== application.id)
    .map((other) => ({
      kind: 'application',
      id: other.id,
      number: other.reference,
      branchId: other.branchId,
      name: other.studentName,
      dateOfBirth: other.dateOfBirth,
      identityHash: other.identityHash,
      guardians: [{ name: other.guardianName, phone: other.guardianPhone }],
    }));
}
