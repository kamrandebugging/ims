import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/prisma/client.js';

export type {
  AuditActor,
  MembershipRole,
  MembershipStatus,
  TenantStatus,
  TenantType,
} from './generated/prisma/client.js';
export { recordAudit } from './audit.js';
export { findAccess, type MembershipAccess } from './access.js';
export { findFeatures, setFeature, type InstituteFeatures } from './features.js';
export { lockInstitute, withInstitute } from './institute.js';
export { planClasses, PLANNED_DAYS } from './class-sessions.js';
export {
  findActiveInstitutes,
  findInstituteBySlug,
  findInvitingInstitute,
  findLinkedInstitute,
  findMerchantInstitute,
} from './link.js';
export { deleteOldLoginData } from './login-cleanup.js';
export { addOutboxEvent } from './outbox.js';
export { placesLeft } from './enroll.js';
export { discountFits, discountsOn, lockEnrollment, moveDiscounts } from './discounts.js';
export { splitEvenly } from './installments.js';
export { type FineResult, setFine } from './fines.js';
export {
  advanceOf,
  type BillingRun,
  createInvoice,
  findUnbilled,
  type InvoiceResult,
  monthBefore,
  monthOf,
} from './invoices.js';
export {
  lockStudents,
  OPEN_INVOICE,
  type OpenInvoice,
  openInvoices,
  remainingOf,
  savePayment,
  sharePayment,
  type Shared,
} from './payments.js';
export {
  createAttempt,
  type GatewayAnswer,
  settleAttempt,
  type Settled,
} from './online-payments.js';
export { ACCOUNTS, type AccountCode, entriesOf, postEntries } from './ledger.js';
export { checkMoney, type MoneyCheckResult } from './money-check.js';
export { lockPayment, payBack, refundableOf } from './refunds.js';
export { INVOICE_JOB, runsOf, startDailyInvoices, startInvoices } from './invoice-jobs.js';
export { type Fee, feeOn } from './fees.js';
export { nextStudentNo } from './student-no.js';
export { admitStudent, type NewGuardian, type NewStudent, reuseGuardian } from './admit-student.js';
export { findOwnMemberships, type OwnMembership } from './person.js';
export { Prisma, PrismaClient };

/**
 * Creates the database client for the API and worker.
 * The address must point to PgBouncer and use the ims_app user.
 */
export function createPrismaClient(connectionString: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString, connectionTimeoutMillis: 5_000 });
  return new PrismaClient({ adapter });
}
