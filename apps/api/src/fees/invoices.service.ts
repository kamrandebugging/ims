import { Inject, Injectable } from '@nestjs/common';
import {
  dayOf,
  type InvoiceDetail,
  invoiceDetailSchema,
  type InvoiceJob,
  invoiceJobSchema,
  type InvoiceList,
  type InvoiceListQuery,
  invoiceSchema,
  type JobStarted,
  today,
} from '@ims/contracts';
import {
  INVOICE_JOB,
  lockStudents,
  type Prisma,
  PrismaClient,
  setFine,
  startInvoices,
  withInstitute,
} from '@ims/db';
import { AuditTrail } from '../academics/audit-trail.js';
import { assertAllBranches, assertInBranch, branchScope, canSee } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { fineBelowPaid, invoiceClosed } from './errors.js';
import { visibleStudents } from '../students/own-students.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.InvoiceGetPayload<object>;
type ItemRow = Prisma.InvoiceItemGetPayload<object>;

const sum = (rows: readonly { amountPaisa: bigint }[]) =>
  rows.reduce((total, { amountPaisa }) => total + amountPaisa, 0n);

@Injectable()
export class InvoicesService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** The newest first. */
  list(principal: Principal, access: RequestAccess, query: InvoiceListQuery): Promise<InvoiceList> {
    const { tenantId } = principal;
    const { limit, cursor, status, month, student_id: studentId, branch_id: branchId } = query;
    return withInstitute(this.db, tenantId, async (tx) => {
      const visible = await this.visible(tx, principal, access, { branchId, studentId });
      const found = await tx.invoice.findMany({
        where: {
          ...visible,
          ...(status && { status }),
          ...(month && { period: new Date(`${month}-01`) }),
          ...(cursor && { id: { lt: cursor } }),
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const data = (await this.shown(tx, tenantId, found.slice(0, limit))).map(({ invoice }) =>
        invoiceSchema.parse(invoice),
      );
      const hasMore = found.length > limit;
      return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
    });
  }

  get(principal: Principal, access: RequestAccess, id: string): Promise<InvoiceDetail> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, (tx) => this.detail(tx, principal, access, id));
  }

  /** The fine is the amount that the owner typed. Zero takes it away. */
  setFine(
    principal: Principal,
    access: RequestAccess,
    id: string,
    amountPaisa: number,
  ): Promise<InvoiceDetail> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const where = { tenantId, id };
      const { enrollmentId } = assertInBranch(access, await tx.invoice.findFirst({ where }));
      const enrollment = await tx.enrollment.findFirst({ where: { tenantId, id: enrollmentId } });
      await lockStudents(tx, [enrollment!.studentId]);
      const answer = await setFine(tx, tenantId, id, BigInt(amountPaisa));
      if (answer.outcome !== 'set') {
        throw answer.outcome === 'closed' ? invoiceClosed() : fineBelowPaid();
      }
      const before = { finePaisa: Number(answer.beforePaisa) };
      const after = { finePaisa: amountPaisa };
      await this.audit.record(tx, principal, 'invoice.set_fine', id, after, before);
      return this.detail(tx, principal, access, id);
    });
  }

  private async detail(
    tx: Transaction,
    principal: Principal,
    access: RequestAccess,
    id: string,
  ): Promise<InvoiceDetail> {
    const { tenantId } = principal;
    const visible = await this.visible(tx, principal, access, {});
    const row = await tx.invoice.findFirst({ where: { ...visible, id } });
    if (!row) throw notFound();
    const [one] = await this.shown(tx, tenantId, [row]);
    const lines = await this.explained(tx, tenantId, access, one!.items);
    return invoiceDetailSchema.parse({ ...one!.invoice, lines });
  }

  generate(
    principal: Principal,
    access: RequestAccess,
    branchId: string | undefined,
  ): Promise<JobStarted> {
    const { tenantId, userId: createdBy } = principal;
    if (!branchId) assertAllBranches(access);
    return withInstitute(this.db, tenantId, async (tx) => {
      const branch =
        branchId &&
        canSee(access, branchId) &&
        (await tx.branch.findFirst({ where: { tenantId, id: branchId } }));
      if (branchId && !branch) throw notFound();
      const day = today();
      const { jobId, isNew } = await startInvoices(tx, tenantId, {
        day,
        createdBy,
        branchId: branchId ?? null,
      });
      if (isNew)
        await this.audit.record(tx, principal, 'invoice.generate', jobId, { day, branchId });
      return { jobId };
    });
  }

  job({ tenantId }: Principal, access: RequestAccess, id: string): Promise<InvoiceJob> {
    return withInstitute(this.db, tenantId, async (tx) => {
      const job = await tx.job.findFirst({ where: { tenantId, id, kind: INVOICE_JOB } });
      // Work for the whole institute is for people who see all of it.
      const open = job?.branchId ? canSee(access, job.branchId) : access.allBranches;
      if (!job || !open) throw notFound();
      return invoiceJobSchema.parse({
        ...job,
        day: dayOf(job.day!),
        createdAt: job.createdAt.toISOString(),
        finishedAt: job.finishedAt?.toISOString() ?? null,
      });
    });
  }

  /** The office sees the invoices of its branches, and a parent those of the children. */
  private async visible(
    tx: Transaction,
    principal: Principal,
    access: RequestAccess,
    asked: { branchId?: string; studentId?: string },
  ): Promise<Prisma.InvoiceWhereInput> {
    const { tenantId } = principal;
    const own = access.scope === 'own';
    // An invoice stays in its branch when the student moves, so the office looks at that.
    const branchId = own ? undefined : await branchScope(tx, access, asked.branchId);
    const students =
      own &&
      (await tx.student.findMany({ where: await visibleStudents(tx, principal, access) })).map(
        ({ id }) => id,
      );
    const enrollments =
      (students || asked.studentId) &&
      (await tx.enrollment.findMany({
        where: {
          AND: [
            { tenantId },
            ...(students ? [{ studentId: { in: students } }] : []),
            ...(asked.studentId ? [{ studentId: asked.studentId }] : []),
          ],
        },
      }));
    return {
      tenantId,
      ...(branchId && { branchId }),
      ...(enrollments && { enrollmentId: { in: enrollments.map(({ id }) => id) } }),
    };
  }

  private async shown(tx: Transaction, tenantId: string, rows: Row[]) {
    const ids = { in: rows.map(({ id }) => id) };
    const items = await tx.invoiceItem.findMany({
      where: { tenantId, invoiceId: ids },
      orderBy: { id: 'asc' },
    });
    const advance = await tx.advanceEntry.findMany({ where: { tenantId, invoiceId: ids } });
    const payments = await tx.paymentAllocation.findMany({ where: { tenantId, invoiceId: ids } });
    const enrollments = await tx.enrollment.findMany({
      where: { tenantId, id: { in: rows.map(({ enrollmentId }) => enrollmentId) } },
    });
    const students = await tx.student.findMany({
      where: { tenantId, id: { in: enrollments.map(({ studentId }) => studentId) } },
    });
    const batches = await tx.batch.findMany({
      where: { tenantId, id: { in: enrollments.map(({ batchId }) => batchId) } },
    });
    return rows.map((row) => {
      const enrollment = enrollments.find(({ id }) => id === row.enrollmentId)!;
      const own = items.filter(({ invoiceId }) => invoiceId === row.id);
      const total = sum(own);
      const used = -sum(advance.filter(({ invoiceId }) => invoiceId === row.id));
      const paid = sum(payments.filter(({ invoiceId }) => invoiceId === row.id));
      return {
        items: own,
        invoice: {
          ...row,
          student: students.find(({ id }) => id === enrollment.studentId),
          batch: batches.find(({ id }) => id === enrollment.batchId),
          month: dayOf(row.period).slice(0, 7),
          dueDate: dayOf(row.dueDate),
          totalPaisa: Number(total),
          advanceUsedPaisa: Number(used),
          paidPaisa: Number(paid),
          remainingPaisa: Number(total - used - paid),
          createdAt: row.createdAt.toISOString(),
        },
      };
    });
  }

  /** Each line with the reason for its amount. */
  private async explained(
    tx: Transaction,
    tenantId: string,
    { scope }: RequestAccess,
    items: ItemRow[],
  ) {
    const idsOf = (name: 'discountId' | 'installmentId') => items.flatMap((one) => one[name] ?? []);
    const discounts = await tx.discount.findMany({
      where: { tenantId, id: { in: idsOf('discountId') } },
    });
    const parts = await tx.installment.findMany({
      where: { tenantId, id: { in: idsOf('installmentId') } },
    });
    const fines = items.filter(({ kind }) => kind === 'late_fee');
    const fine = sum(fines);
    const rest = items.filter(({ kind }) => kind !== 'late_fee');
    const lines = rest.map(({ kind, amountPaisa, percent, discountId, installmentId }) => {
      const discount = discounts.find(({ id }) => id === discountId);
      const part = parts.find(({ id }) => id === installmentId);
      const reason =
        (percent !== null && `Joined late in the month: ${percent}% of the fee.`) ||
        // The note of the office about a discount is not for parents.
        (discount && (scope === 'all' ? discount.reason : 'Discount.')) ||
        (part && `Installment of ${dayOf(part.dueDate)}.`) ||
        null;
      return { kind, amountPaisa: Number(amountPaisa), reason };
    });
    // The owner can change a fine. Everybody sees one line with the amount of now.
    if (fine === 0n) return lines;
    return [...lines, { kind: 'late_fee', amountPaisa: Number(fine), reason: null }];
  }
}
