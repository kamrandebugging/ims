import { Inject, Injectable } from '@nestjs/common';
import type { PaymentLink } from '@ims/contracts';
import {
  findFeatures,
  findLinkedInstitute,
  OPEN_INVOICE,
  type Prisma,
  PrismaClient,
  remainingOf,
  withInstitute,
} from '@ims/db';
import { deriveKey, open, PaymentProviders, randomToken, seal, sha256 } from '@ims/server';
import { AuditTrail } from '../academics/audit-trail.js';
import { assertInBranch } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import { ENV, type Env } from '../env.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { invoiceNotOpen, paymentsNotReady } from './errors.js';

type Transaction = Prisma.TransactionClient;

const DAY = 24 * 60 * 60 * 1000;
/** From one monthly invoice to the next. */
const VALID = 30 * DAY;
/** A link that ends sooner is not given again. */
const LEFT = 7 * DAY;

/** What a link opens. Nothing of it may come from a browser. */
export interface LinkedInvoice {
  tenantId: string;
  invoiceId: string;
  invoiceNo: string;
  /** What is to pay at this moment. Zero when the invoice is paid. */
  amountPaisa: bigint;
}

@Injectable()
export class PaymentLinksService {
  private readonly key: Buffer;

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(PaymentProviders) private readonly providers: PaymentProviders,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.key = deriveKey(env.PAYMENT_SECRET, 'payment-link');
  }

  /** The link of an invoice. One that is good for another week is given again. */
  create(principal: Principal, access: RequestAccess, invoiceId: string): Promise<PaymentLink> {
    const { tenantId, userId: createdBy } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      // Two requests at the same moment give the same link.
      await tx.$queryRaw`SELECT 1 FROM invoices WHERE id = ${invoiceId}::uuid FOR NO KEY UPDATE`;
      const invoice = assertInBranch(
        access,
        await tx.invoice.findFirst({ where: { tenantId, id: invoiceId } }),
      );
      if (!OPEN_INVOICE.includes(invoice.status)) throw invoiceNotOpen();
      const ready = await tx.merchantAccount.findFirst({
        where: { tenantId, status: 'active', gateway: { in: this.providers.names } },
      });
      if (!ready) throw paymentsNotReady();

      const before = await tx.paymentLink.findFirst({
        where: {
          ...{ tenantId, invoiceId, cancelledAt: null },
          expiresAt: { gt: new Date(Date.now() + LEFT) },
        },
      });
      if (before) return this.shown(before, open(this.key, before.tokenSealed));

      const token = randomToken();
      const row = await tx.paymentLink.create({
        data: {
          ...{ tenantId, invoiceId, createdBy },
          tokenHash: sha256(token),
          tokenSealed: seal(this.key, token),
          expiresAt: new Date(Date.now() + VALID),
        },
      });
      await this.audit.record(tx, principal, 'payment_link.create', row.id, { invoiceId });
      return this.shown(row, token);
    });
  }

  /** From now on the link opens nothing. A payment that has started is still recorded. */
  cancel(
    principal: Principal,
    access: RequestAccess,
    invoiceId: string,
    id: string,
  ): Promise<{ status: 'cancelled' }> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      assertInBranch(access, await tx.invoice.findFirst({ where: { tenantId, id: invoiceId } }));
      const { count } = await tx.paymentLink.updateMany({
        where: { tenantId, id, invoiceId, cancelledAt: null },
        data: { cancelledAt: new Date() },
      });
      if (count === 0) throw notFound();
      await this.audit.record(tx, principal, 'payment_link.cancel', id, { invoiceId });
      return { status: 'cancelled' };
    });
  }

  /** For somebody without a login. The same answer for every reason why it does not open. */
  async open(token: string): Promise<LinkedInvoice> {
    const tokenHash = sha256(token);
    const tenantId = await findLinkedInstitute(this.db, tokenHash);
    if (!tenantId) throw notFound();
    return withInstitute(this.db, tenantId, (tx) => this.opened(tx, tenantId, tokenHash));
  }

  private async opened(tx: Transaction, tenantId: string, tokenHash: string) {
    const link = await tx.paymentLink.findFirst({
      where: { tenantId, tokenHash, cancelledAt: null, expiresAt: { gt: new Date() } },
    });
    const tenant = await tx.tenant.findFirst({ where: { id: tenantId, status: 'active' } });
    if (!link || !tenant) throw notFound();
    const { features } = await findFeatures(tx, tenantId);
    if (!features.includes('online_payments')) throw notFound();

    const { invoiceId } = link;
    const invoice = (await tx.invoice.findFirst({ where: { tenantId, id: invoiceId } }))!;
    const toPay = OPEN_INVOICE.includes(invoice.status);
    return {
      tenantId,
      invoiceId,
      invoiceNo: invoice.invoiceNo,
      amountPaisa: toPay ? (await remainingOf(tx, tenantId, [invoiceId])).get(invoiceId)! : 0n,
    };
  }

  private shown({ id, expiresAt }: { id: string; expiresAt: Date }, token: string): PaymentLink {
    // After "#" the token never reaches a server log.
    return { id, url: `${this.env.WEB_URL}/pay#${token}`, expiresAt: expiresAt.toISOString() };
  }
}
