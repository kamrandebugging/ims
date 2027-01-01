import { Inject, Injectable } from '@nestjs/common';
import {
  type CreateRefund,
  dayOf,
  type Ledger,
  ledgerSchema,
  type MoneyCheckList,
  type MoneyCheckListQuery,
  moneyCheckSchema,
  type Refund,
  type RefundList,
  type RefundListQuery,
  refundSchema,
} from '@ims/contracts';
import {
  lockPayment,
  payBack,
  type Prisma,
  PrismaClient,
  refundableOf,
  withInstitute,
} from '@ims/db';
import { AuditTrail } from '../academics/audit-trail.js';
import { assertInBranch, branchScope } from '../access/branch-scope.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { refundDecided, refundTooLarge } from './errors.js';
import { onlyOnce } from './once.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.RefundGetPayload<object>;

@Injectable()
export class RefundsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** Asks for a refund. No money moves until the owner approves it. */
  request(
    principal: Principal,
    access: RequestAccess,
    paymentId: string,
    key: string,
    wanted: CreateRefund,
  ): Promise<Refund> {
    const { tenantId, userId: requestedBy } = principal;
    return withInstitute(this.db, tenantId, (tx) =>
      onlyOnce(
        tx,
        principal,
        { key, operation: 'payment.refund', request: { paymentId, ...wanted } },
        async () => {
          const payment = assertInBranch(
            access,
            await tx.payment.findFirst({ where: { tenantId, id: paymentId } }),
          );
          const { reason } = wanted;
          const amountPaisa = BigInt(wanted.amountPaisa);
          await lockPayment(tx, payment);
          if (amountPaisa > (await refundableOf(tx, payment))) throw refundTooLarge();
          const { branchId } = payment;
          const row = await tx.refund.create({
            data: { tenantId, branchId, paymentId, amountPaisa, reason, requestedBy },
          });
          const [refund] = await this.shown(tx, tenantId, [row]);
          const after = {
            paymentId,
            receiptNo: refund!.receiptNo,
            amountPaisa: wanted.amountPaisa,
          };
          await this.audit.record(
            tx,
            principal,
            'refund.request',
            row.id,
            after,
            undefined,
            reason,
          );
          return refund!;
        },
      ),
    );
  }

  /** The first decision counts and stays. An approval moves the money in the same moment. */
  decide(
    principal: Principal,
    access: RequestAccess,
    id: string,
    status: 'approved' | 'rejected',
    note: string | null,
  ): Promise<Refund> {
    const { tenantId, userId: decidedBy } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const where = { tenantId, id };
      const { paymentId, amountPaisa } = assertInBranch(
        access,
        await tx.refund.findFirst({ where }),
      );
      const payment = (await tx.payment.findFirst({ where: { tenantId, id: paymentId } }))!;
      await lockPayment(tx, payment);
      const { count } = await tx.refund.updateMany({
        where: { ...where, status: 'pending' },
        data: { status, note, decidedBy, decidedAt: new Date() },
      });
      if (count === 0) throw refundDecided();
      if (status === 'approved') await payBack(tx, { id, amountPaisa }, payment);
      const verb = status === 'approved' ? 'approve' : 'reject';
      const after = { status, note, amountPaisa: Number(amountPaisa) };
      await this.audit.record(tx, principal, `refund.${verb}`, id, after, { status: 'pending' });
      const row = await tx.refund.findFirst({ where });
      return (await this.shown(tx, tenantId, [row!]))[0]!;
    });
  }

  list(
    { tenantId }: Principal,
    access: RequestAccess,
    query: RefundListQuery,
  ): Promise<RefundList> {
    const { limit, cursor, status, payment_id: paymentId } = query;
    return withInstitute(this.db, tenantId, async (tx) => {
      const branchId = await branchScope(tx, access, query.branch_id);
      const found = await tx.refund.findMany({
        where: {
          tenantId,
          ...(branchId && { branchId }),
          ...(status && { status }),
          ...(paymentId && { paymentId }),
          ...(cursor && { id: { lt: cursor } }),
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const data = await this.shown(tx, tenantId, found.slice(0, limit));
      const hasMore = found.length > limit;
      return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
    });
  }

  /** The entries of a payment with the ones that took it back. */
  ledger({ tenantId }: Principal, access: RequestAccess, paymentId: string): Promise<Ledger> {
    return withInstitute(this.db, tenantId, async (tx) => {
      assertInBranch(access, await tx.payment.findFirst({ where: { tenantId, id: paymentId } }));
      const refunds = await tx.refund.findMany({ where: { tenantId, paymentId } });
      const entries = await tx.ledgerEntry.findMany({
        where: {
          tenantId,
          OR: [{ paymentId }, { refundId: { in: refunds.map(({ id }) => id) } }],
        },
        orderBy: { id: 'asc' },
      });
      const accounts = await tx.account.findMany({ where: { tenantId } });
      return ledgerSchema.parse({
        data: entries.map((entry) => ({
          ...entry,
          account: accounts.find(({ id }) => id === entry.accountId)!.code,
          debitPaisa: Number(entry.debitPaisa),
          creditPaisa: Number(entry.creditPaisa),
          createdAt: entry.createdAt.toISOString(),
        })),
      });
    });
  }

  /** What the daily checks found, the newest first. */
  checks(
    { tenantId }: Principal,
    access: RequestAccess,
    query: MoneyCheckListQuery,
  ): Promise<MoneyCheckList> {
    const { limit, cursor } = query;
    return withInstitute(this.db, tenantId, async (tx) => {
      const branchId = await branchScope(tx, access, query.branch_id);
      const found = await tx.moneyCheck.findMany({
        where: {
          tenantId,
          ...(branchId && { branchId }),
          ...(cursor && { id: { lt: cursor } }),
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const data = found.slice(0, limit).map((row) =>
        moneyCheckSchema.parse({
          ...row,
          day: dayOf(row.day),
          paymentsPaisa: Number(row.paymentsPaisa),
          refundsPaisa: Number(row.refundsPaisa),
          allocatedPaisa: Number(row.allocatedPaisa),
          advancePaisa: Number(row.advancePaisa),
          ledgerPaisa: Number(row.ledgerPaisa),
          checkedAt: row.createdAt.toISOString(),
        }),
      );
      const hasMore = found.length > limit;
      return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
    });
  }

  private async shown(tx: Transaction, tenantId: string, rows: Row[]): Promise<Refund[]> {
    const payments = await tx.payment.findMany({
      where: { tenantId, id: { in: rows.map(({ paymentId }) => paymentId) } },
    });
    const students = await tx.student.findMany({
      where: { tenantId, id: { in: payments.map(({ studentId }) => studentId) } },
    });
    const people = await tx.user.findMany({
      where: { id: { in: rows.flatMap((row) => [row.requestedBy, row.decidedBy ?? []].flat()) } },
      select: { id: true, name: true },
    });
    const nameOf = (userId: string | null) => people.find(({ id }) => id === userId)!.name;
    return rows.map((row) => {
      const payment = payments.find(({ id }) => id === row.paymentId)!;
      return refundSchema.parse({
        ...row,
        receiptNo: payment.receiptNo,
        student: students.find(({ id }) => id === payment.studentId),
        amountPaisa: Number(row.amountPaisa),
        requestedBy: nameOf(row.requestedBy),
        requestedAt: row.createdAt.toISOString(),
        decision: row.decidedAt && {
          by: nameOf(row.decidedBy),
          at: row.decidedAt.toISOString(),
          note: row.note,
        },
      });
    });
  }
}
