import { Inject, Injectable } from '@nestjs/common';
import type { ApproveApplication, ApprovedApplication, RejectApplication } from '@ims/contracts';
import { nextStudentNo, type Prisma, PrismaClient, recordAudit, withInstitute } from '@ims/db';
import { LogContext } from '@ims/server';
import { assertInBranch } from '../access/branch-scope.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { findDuplicates } from './duplicates.js';
import { alreadyDecided, possibleDuplicate } from './errors.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.ApplicationGetPayload<object>;

/** Approves or rejects an application, once. */
@Injectable()
export class DecisionsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  /** Everything or nothing. Approving again gives the same student. */
  approve(
    { tenantId, userId }: Principal,
    access: RequestAccess,
    id: string,
    { duplicateReason }: ApproveApplication,
  ): Promise<ApprovedApplication> {
    return withInstitute(this.db, tenantId, async (tx) => {
      const row = await this.find(tx, tenantId, access, id);
      const decision = { status: 'approved' as const, decidedBy: userId, decidedAt: new Date() };
      if (!(await this.decide(tx, row, decision))) {
        const student = await tx.student.findFirst({ where: { tenantId, applicationId: id } });
        if (!student) throw alreadyDecided();
        return approved(student);
      }

      // The number comes first: its lock makes other approvals wait until this one is done.
      const studentNo = await nextStudentNo(tx, tenantId);
      // Looked for behind that lock, so the same child in two approvals is noticed too.
      const { matches, inOtherBranches } = await findDuplicates(tx, access, row);
      const duplicates = matches.length + inOtherBranches;
      if (duplicates > 0 && !duplicateReason) throw possibleDuplicate();

      const student = await tx.student.create({
        data: {
          tenantId,
          branchId: row.branchId,
          studentNo,
          applicationId: id,
          name: row.studentName,
          dateOfBirth: row.dateOfBirth,
          gender: row.gender,
          identitySealed: row.identitySealed,
          identityHash: row.identityHash,
          identityLast4: row.identityLast4,
          address: row.address,
        },
      });
      const guardianId = await this.guardianOf(tx, row);
      await tx.studentGuardian.create({
        data: { tenantId, studentId: student.id, guardianId, relation: row.guardianRelation },
      });
      await this.audit(tx, row, 'application.approve', userId, {
        status: 'approved',
        studentId: student.id,
        studentNo,
        guardianId,
        ...(duplicates > 0 && { duplicates, duplicateReason }),
      });
      return approved(student);
    });
  }

  async reject(
    { tenantId, userId }: Principal,
    access: RequestAccess,
    id: string,
    { reason }: RejectApplication,
  ): Promise<void> {
    await withInstitute(this.db, tenantId, async (tx) => {
      const row = await this.find(tx, tenantId, access, id);
      const decision = {
        status: 'rejected' as const,
        decidedBy: userId,
        decidedAt: new Date(),
        rejectionReason: reason,
      };
      if (!(await this.decide(tx, row, decision))) throw alreadyDecided();
      await this.audit(tx, row, 'application.reject', userId, { status: 'rejected', reason });
    });
  }

  private async find(tx: Transaction, tenantId: string, access: RequestAccess, id: string) {
    return assertInBranch(access, await tx.application.findFirst({ where: { tenantId, id } }));
  }

  /** False when somebody else decided. Of two at the same moment, the second waits here. */
  private async decide(
    tx: Transaction,
    { tenantId, id }: Row,
    data: Prisma.ApplicationUncheckedUpdateManyInput,
  ): Promise<boolean> {
    const { count } = await tx.application.updateMany({
      where: { tenantId, id, status: 'new' },
      data,
    });
    return count === 1;
  }

  /** A parent with the same phone number and name already has a child here. */
  private async guardianOf(tx: Transaction, row: Row): Promise<string> {
    const { tenantId, guardianName, guardianPhone: phone, whatsappConsentedAt } = row;
    const known = await tx.guardian.findFirst({
      where: { tenantId, phone, name: { equals: guardianName, mode: 'insensitive' } },
    });
    if (!known) {
      const data = { tenantId, name: guardianName, phone, email: row.guardianEmail };
      return (await tx.guardian.create({ data: { ...data, whatsappConsentedAt } })).id;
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

  private audit(
    tx: Transaction,
    row: Row,
    action: string,
    userId: string,
    after: Record<string, unknown>,
  ) {
    return recordAudit(tx, {
      tenantId: row.tenantId,
      actor: { type: 'user', userId },
      action,
      recordType: 'application',
      recordId: row.id,
      before: { status: 'new' },
      after,
      requestId: this.logs.requestId(),
    });
  }
}

const approved = ({ id, studentNo }: { id: string; studentNo: string }): ApprovedApplication => ({
  status: 'approved',
  student: { id, studentNo },
});
