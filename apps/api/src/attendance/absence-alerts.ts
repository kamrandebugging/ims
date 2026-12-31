import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@ims/db';
import { Keys } from '../auth/keys.js';
import { queueMessage } from '../auth/login-codes.js';

type Transaction = Prisma.TransactionClient;

export interface Absent {
  recordId: string;
  studentId: string;
  studentName: string;
}
export interface TaughtClass {
  tenantId: string;
  batchName: string;
  date: string;
}

/** Tells parents about their children, once for each class, and only with their consent. */
@Injectable()
export class AbsenceAlerts {
  constructor(@Inject(Keys) private readonly keys: Keys) {}

  /** In the transaction of the attendance, so an alert is never lost or sent for nothing. */
  async send(tx: Transaction, taught: TaughtClass, absent: Absent[]): Promise<void> {
    const reached = await this.write(tx, taught, absent, 'student_absent', 'student.absent');
    if (reached.length === 0) return;
    await tx.attendanceRecord.updateMany({
      where: { tenantId: taught.tenantId, id: { in: reached } },
      data: { alertedAt: new Date(), correctedAt: null },
    });
  }

  /** Only after a person chose it. False: the parent cannot be reached any more. */
  async sendCorrection(tx: Transaction, taught: TaughtClass, child: Absent): Promise<boolean> {
    const template = 'absence_corrected';
    const reached = await this.write(tx, taught, [child], template, 'student.absent_corrected');
    return reached.length > 0;
  }

  /** The records whose parent gets the message. */
  private async write(
    tx: Transaction,
    { tenantId, batchName, date }: TaughtClass,
    children: Absent[],
    template: 'student_absent' | 'absence_corrected',
    type: string,
  ): Promise<string[]> {
    if (children.length === 0) return [];
    const links = await tx.studentGuardian.findMany({
      where: { tenantId, isMain: true, studentId: { in: children.map((one) => one.studentId) } },
    });
    const guardians = await tx.guardian.findMany({
      where: { tenantId, id: { in: links.map(({ guardianId }) => guardianId) } },
    });
    const reached: string[] = [];
    for (const { recordId, studentId, studentName } of children) {
      const link = links.find((one) => one.studentId === studentId);
      const guardian = guardians.find(({ id }) => id === link?.guardianId);
      if (!guardian?.whatsappConsentedAt) continue;
      const values = { studentName, batchName, date };
      const to = { phone: guardian.phone };
      await queueMessage(tx, this.keys, tenantId, type, { to, template, values });
      reached.push(recordId);
    }
    return reached;
  }
}
