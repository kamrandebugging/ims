import { Inject, Injectable } from '@nestjs/common';
import {
  addDays,
  type CashPayment,
  type CashPreview,
  cashPreviewSchema,
  dayOf,
  type Payment,
  type PaymentList,
  type PaymentListQuery,
  paymentSchema,
  type ReceiptLink,
  type StudentBalance,
  studentBalanceSchema,
  today,
} from '@ims/contracts';
import {
  advanceOf,
  lockStudents,
  openInvoices,
  type Prisma,
  PrismaClient,
  savePayment,
  type Shared,
  sharePayment,
  withInstitute,
} from '@ims/db';
import { LINK_SECONDS } from '@ims/server';
import { AuditTrail } from '../academics/audit-trail.js';
import { branchScope } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import { FilesService } from '../files/files.service.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { visibleStudents } from '../students/own-students.js';
import {
  chooseInvoice,
  invoiceNotOpen,
  notOneFamily,
  paidOnRefused,
  receiptNotReady,
} from './errors.js';
import { onlyOnce } from './once.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.PaymentGetPayload<object>;
type StudentRow = Prisma.StudentGetPayload<object>;

/** Cash that was taken some days ago, for example when the internet was down. */
const DAYS_BACK = 31;

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  /**
   * What the payment would do, by the same calculation as the saving. It changes nothing.
   */
  preview(principal: Principal, access: RequestAccess, wanted: CashPayment): Promise<CashPreview> {
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const { students, shared } = await this.calculate(tx, principal, access, wanted);
      return cashPreviewSchema.parse({
        amountPaisa: wanted.amountPaisa,
        invoices: shared.parts.map(({ invoice, amountPaisa }) => {
          const left = invoice.remainingPaisa - amountPaisa;
          return {
            ...invoice,
            student: students.find(({ id }) => id === invoice.studentId),
            month: invoice.period.slice(0, 7),
            remainingPaisa: Number(invoice.remainingPaisa),
            paysPaisa: Number(amountPaisa),
            leftPaisa: Number(left),
            statusAfter: left === 0n ? 'paid' : amountPaisa > 0n ? 'partial' : invoice.status,
          };
        }),
        advancePaisa: Number(shared.advancePaisa),
      });
    });
  }

  /** Cash is saved with its receipt, or not at all. The same key never saves it twice. */
  takeCash(
    principal: Principal,
    access: RequestAccess,
    key: string,
    wanted: CashPayment,
  ): Promise<Payment> {
    const { tenantId, userId: receivedBy } = principal;
    return withInstitute(this.db, tenantId, (tx) =>
      onlyOnce(tx, principal, { key, operation: 'payment.cash', request: wanted }, async () => {
        const { students, shared, paidOn } = await this.calculate(tx, principal, access, wanted);
        const [first] = students;
        const row = await savePayment(
          tx,
          {
            tenantId,
            branchId: first!.branchId,
            studentId: first!.id,
            provider: 'cash',
            amountPaisa: BigInt(wanted.amountPaisa),
            paidOn,
            receivedBy,
          },
          shared,
        );
        const [payment] = await this.shown(tx, tenantId, [row]);
        await this.audit.record(tx, principal, 'payment.receive_cash', row.id, {
          receiptNo: row.receiptNo,
          amountPaisa: wanted.amountPaisa,
          paidOn,
          invoices: payment!.invoices,
          advancePaisa: payment!.advancePaisa,
        });
        return payment!;
      }),
    );
  }

  /** The newest first. */
  list(principal: Principal, access: RequestAccess, query: PaymentListQuery): Promise<PaymentList> {
    const { tenantId } = principal;
    const { limit, cursor, student_id: studentId, paid_on: paidOn, branch_id: branchId } = query;
    return withInstitute(this.db, tenantId, async (tx) => {
      const visible = await this.visible(tx, principal, access, branchId);
      const found = await tx.payment.findMany({
        where: {
          AND: [
            visible,
            ...(studentId ? [await this.ofStudents(tx, tenantId, [studentId])] : []),
            ...(paidOn ? [{ paidOn: new Date(paidOn) }] : []),
            ...(cursor ? [{ id: { lt: cursor } }] : []),
          ],
        },
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const data = await this.shown(tx, tenantId, found.slice(0, limit));
      const hasMore = found.length > limit;
      return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
    });
  }

  get(principal: Principal, access: RequestAccess, id: string): Promise<Payment> {
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const row = await this.found(tx, principal, access, id);
      return (await this.shown(tx, principal.tenantId, [row]))[0]!;
    });
  }

  /** A link that works for 10 minutes. */
  async receipt(principal: Principal, access: RequestAccess, id: string): Promise<ReceiptLink> {
    const { tenantId } = principal;
    const { receiptFileId } = await withInstitute(this.db, tenantId, (tx) =>
      this.found(tx, principal, access, id),
    );
    if (!receiptFileId) throw receiptNotReady();
    const expiresAt = new Date(Date.now() + LINK_SECONDS * 1000).toISOString();
    return { url: await this.files.link(tenantId, receiptFileId), expiresAt };
  }

  balance(principal: Principal, access: RequestAccess, studentId: string): Promise<StudentBalance> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      await this.students(tx, principal, access, [studentId]);
      const open = await openInvoices(tx, tenantId, [studentId]);
      return studentBalanceSchema.parse({
        studentId,
        owedPaisa: Number(open.reduce((sum, one) => sum + one.remainingPaisa, 0n)),
        advancePaisa: Number(await advanceOf(tx, tenantId, studentId)),
        invoices: open.map((one) => ({
          ...one,
          month: one.period.slice(0, 7),
          remainingPaisa: Number(one.remainingPaisa),
        })),
      });
    });
  }

  private async calculate(
    tx: Transaction,
    principal: Principal,
    access: RequestAccess,
    { studentIds, amountPaisa, invoiceIds = [], ...wanted }: CashPayment,
  ): Promise<{ students: StudentRow[]; shared: Shared; paidOn: string }> {
    const { tenantId } = principal;
    const now = today();
    const paidOn = wanted.paidOn ?? now;
    if (paidOn > now || paidOn < addDays(now, -DAYS_BACK)) throw paidOnRefused();
    const students = await this.students(tx, principal, access, studentIds);
    await this.assertFamily(tx, tenantId, studentIds);
    await lockStudents(tx, studentIds);
    const open = await openInvoices(tx, tenantId, studentIds);
    if (invoiceIds.some((id) => !open.some((one) => one.id === id))) throw invoiceNotOpen();
    if (invoiceIds.length === 0 && open.length > 1) {
      const settings = await tx.tenantSettings.findFirst({ where: { tenantId } });
      if (settings!.paymentOrder === 'chosen_by_staff') throw chooseInvoice();
    }
    return { students, shared: sharePayment(BigInt(amountPaisa), open, invoiceIds), paidOn };
  }

  /** In the order that was asked. One that this person may not see is not found. */
  private async students(
    tx: Transaction,
    principal: Principal,
    access: RequestAccess,
    ids: string[],
  ): Promise<StudentRow[]> {
    const visible = await visibleStudents(tx, principal, access);
    const rows = await tx.student.findMany({ where: { AND: [visible, { id: { in: ids } }] } });
    return ids.map((id) => {
      const row = rows.find((one) => one.id === id);
      if (!row) throw notFound();
      return row;
    });
  }

  private async assertFamily(tx: Transaction, tenantId: string, ids: string[]): Promise<void> {
    if (ids.length === 1) return;
    const links = await tx.studentGuardian.findMany({
      where: { tenantId, studentId: { in: ids } },
    });
    const guardians = new Set(links.map(({ guardianId }) => guardianId));
    const shared = [...guardians].some((guardianId) =>
      ids.every((studentId) =>
        links.some((one) => one.guardianId === guardianId && one.studentId === studentId),
      ),
    );
    if (!shared) throw notOneFamily();
  }

  private async found(tx: Transaction, principal: Principal, access: RequestAccess, id: string) {
    const visible = await this.visible(tx, principal, access);
    const row = await tx.payment.findFirst({ where: { AND: [visible, { id }] } });
    if (!row) throw notFound();
    return row;
  }

  /** The office sees the payments of its branches, and a parent those of the children. */
  private async visible(
    tx: Transaction,
    principal: Principal,
    access: RequestAccess,
    askedBranch?: string,
  ): Promise<Prisma.PaymentWhereInput> {
    const { tenantId } = principal;
    if (access.scope !== 'own') {
      const branchId = await branchScope(tx, access, askedBranch);
      return { tenantId, ...(branchId && { branchId }) };
    }
    const own = await tx.student.findMany({ where: await visibleStudents(tx, principal, access) });
    const ids = own.map(({ id }) => id);
    const rows = await tx.payment.findMany({ where: await this.ofStudents(tx, tenantId, ids) });
    const shown = await this.shown(tx, tenantId, rows);
    // A receipt that also names a child of somebody else stays closed.
    const allowed = shown.filter(({ students }) => students.every(({ id }) => ids.includes(id)));
    return { tenantId, id: { in: allowed.map(({ id }) => id) } };
  }

  /** Payments that name one of these students, as the payer or on an invoice. */
  private async ofStudents(
    tx: Transaction,
    tenantId: string,
    studentIds: string[],
  ): Promise<Prisma.PaymentWhereInput> {
    const enrollments = await tx.enrollment.findMany({
      where: { tenantId, studentId: { in: studentIds } },
    });
    const invoices = await tx.invoice.findMany({
      where: { tenantId, enrollmentId: { in: enrollments.map(({ id }) => id) } },
    });
    const parts = await tx.paymentAllocation.findMany({
      where: { tenantId, invoiceId: { in: invoices.map(({ id }) => id) } },
    });
    const ids = [...new Set(parts.map(({ paymentId }) => paymentId))];
    return { tenantId, OR: [{ studentId: { in: studentIds } }, { id: { in: ids } }] };
  }

  private async shown(tx: Transaction, tenantId: string, rows: Row[]): Promise<Payment[]> {
    const where = { tenantId, paymentId: { in: rows.map(({ id }) => id) } };
    // As on the receipt. What was given back later is a sum of its own.
    const received = { ...where, refundId: null };
    const parts = await tx.paymentAllocation.findMany({ where: received, orderBy: { id: 'asc' } });
    const advance = await tx.advanceEntry.findMany({ where: received });
    const refunds = await tx.refund.findMany({ where: { ...where, status: 'approved' } });
    const invoices = await tx.invoice.findMany({
      where: { tenantId, id: { in: parts.map(({ invoiceId }) => invoiceId) } },
    });
    const enrollments = await tx.enrollment.findMany({
      where: { tenantId, id: { in: invoices.map(({ enrollmentId }) => enrollmentId) } },
    });
    const studentIds = [...rows, ...enrollments].map(({ studentId }) => studentId);
    const students = await tx.student.findMany({ where: { tenantId, id: { in: studentIds } } });
    const people = await tx.user.findMany({
      where: { id: { in: rows.flatMap(({ receivedBy }) => receivedBy ?? []) } },
      select: { id: true, name: true },
    });
    return rows.map((row) => {
      const own = parts
        .filter(({ paymentId }) => paymentId === row.id)
        .map(({ invoiceId, amountPaisa }) => {
          const invoice = invoices.find(({ id }) => id === invoiceId)!;
          const { studentId } = enrollments.find(({ id }) => id === invoice.enrollmentId)!;
          const { id, invoiceNo } = invoice;
          const month = dayOf(invoice.period).slice(0, 7);
          return { id, invoiceNo, studentId, month, paidPaisa: Number(amountPaisa) };
        });
      const named = [...new Set([row.studentId, ...own.map(({ studentId }) => studentId)])];
      const sumOf = (entries: { paymentId: string | null; amountPaisa: bigint }[]) =>
        Number(
          entries
            .filter(({ paymentId }) => paymentId === row.id)
            .reduce((sum, { amountPaisa }) => sum + amountPaisa, 0n),
        );
      const cash = row.provider === 'cash';
      return paymentSchema.parse({
        ...row,
        source: cash ? 'cash' : 'online',
        method: 'cash',
        gateway: cash ? null : row.provider,
        transactionId: row.providerTxnId,
        amountPaisa: Number(row.amountPaisa),
        paidOn: dayOf(row.paidOn),
        receivedBy: people.find(({ id }) => id === row.receivedBy)?.name ?? 'Online payment',
        students: named.map((id) => students.find((one) => one.id === id)),
        invoices: own,
        advancePaisa: sumOf(advance),
        refundedPaisa: sumOf(refunds),
        createdAt: row.createdAt.toISOString(),
      });
    });
  }
}
