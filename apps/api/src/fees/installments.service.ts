import { Inject, Injectable } from '@nestjs/common';
import {
  dayOf,
  type Installments,
  installmentsSchema,
  type SetInstallments,
  today,
} from '@ims/contracts';
import {
  feeOn,
  lockEnrollment,
  type Prisma,
  PrismaClient,
  splitEvenly,
  withInstitute,
} from '@ims/db';
import { AuditTrail } from '../academics/audit-trail.js';
import { notActive } from '../academics/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import {
  installmentDates,
  installmentPaid,
  noFeePlan,
  notForMonthly,
  wrongTotal,
} from './errors.js';
import { visibleEnrollment } from './visible-enrollment.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.InstallmentGetPayload<object>;

const sum = (amounts: readonly bigint[]) => amounts.reduce((total, one) => total + one, 0n);

@Injectable()
export class InstallmentsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  get(principal: Principal, access: RequestAccess, id: string): Promise<Installments> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      await visibleEnrollment(tx, principal, access, id);
      return shown(id, await this.stored(tx, tenantId, id));
    });
  }

  set(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { parts }: SetInstallments,
  ): Promise<Installments> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const { enrollment } = await visibleEnrollment(tx, principal, access, id);
      await lockEnrollment(tx, id);
      if (enrollment.status !== 'active') throw notActive();
      const joined = dayOf(enrollment.startedOn);
      const before = await this.stored(tx, tenantId, id);
      const paid = before.filter((row) => row.paidAt !== null);
      const keeps = (row: Row) =>
        parts.some(
          ({ dueDate, amountPaisa }) =>
            dueDate === dayOf(row.dueDate) &&
            (amountPaisa === undefined || BigInt(amountPaisa) === row.amountPaisa),
        );
      if (!paid.every(keeps)) throw installmentPaid();

      const open = parts
        .filter(({ dueDate }) => !paid.some((row) => dayOf(row.dueDate) === dueDate))
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      if (open.some(({ dueDate }) => dueDate < joined)) throw installmentDates();
      if (parts.length > 0) {
        // A fee that is split keeps its total, whatever the price is now.
        const total =
          before.length > 0
            ? sum(before.map((row) => row.amountPaisa))
            : await this.feeToSplit(tx, tenantId, enrollment, joined);
        const rest = total - sum(paid.map((row) => row.amountPaisa));
        const even = splitEvenly(rest, open.length);
        const amounts = open.map(({ amountPaisa }, i) =>
          amountPaisa === undefined ? even[i]! : BigInt(amountPaisa),
        );
        if (sum(amounts) !== rest || amounts.some((one) => one < 1n)) throw wrongTotal(total);
        await this.removeOpen(tx, tenantId, id);
        await tx.installment.createMany({
          data: open.map(({ dueDate }, i) => ({
            tenantId,
            enrollmentId: id,
            dueDate: new Date(dueDate),
            amountPaisa: amounts[i]!,
          })),
        });
      } else {
        await this.removeOpen(tx, tenantId, id);
      }
      const after = shown(id, await this.stored(tx, tenantId, id));
      const [now, old] = [{ parts: after.parts }, { parts: shown(id, before).parts }];
      await this.audit.record(tx, principal, 'enrollment.set_installments', id, now, old);
      return after;
    });
  }

  private async feeToSplit(
    tx: Transaction,
    tenantId: string,
    enrollment: { batchId: string },
    joined: string,
  ): Promise<bigint> {
    const fee = await feeOn(tx, tenantId, enrollment, today() > joined ? today() : joined);
    if (!fee) throw noFeePlan();
    if (fee.frequency === 'monthly') throw notForMonthly();
    return fee.feePaisa;
  }

  private async stored(tx: Transaction, tenantId: string, enrollmentId: string): Promise<Row[]> {
    const rows = await tx.installment.findMany({ where: { tenantId, enrollmentId } });
    return rows.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
  }

  private removeOpen(tx: Transaction, tenantId: string, enrollmentId: string) {
    return tx.installment.deleteMany({ where: { tenantId, enrollmentId, paidAt: null } });
  }
}

function shown(enrollmentId: string, rows: Row[]): Installments {
  const total = sum(rows.map((row) => row.amountPaisa));
  const paid = sum(rows.filter((row) => row.paidAt !== null).map((row) => row.amountPaisa));
  return installmentsSchema.parse({
    enrollmentId,
    totalPaisa: Number(total),
    paidPaisa: Number(paid),
    remainingPaisa: Number(total - paid),
    parts: rows.map((row, i) => ({
      id: row.id,
      number: i + 1,
      dueDate: dayOf(row.dueDate),
      amountPaisa: Number(row.amountPaisa),
      status: row.paidAt ? 'paid' : 'unpaid',
      paidAt: row.paidAt?.toISOString() ?? null,
    })),
  });
}
