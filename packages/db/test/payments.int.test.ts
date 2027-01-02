import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPrismaClient,
  openInvoices,
  type Prisma,
  type PrismaClient,
  savePayment,
  sharePayment,
} from '../src/index.js';
import { type Classroom, classroom, refused } from './support/classroom.js';
import { inRollback } from './support/institute.js';

const url = process.env['DATABASE_URL'];
const migrationUrl = process.env['MIGRATION_DATABASE_URL'];
if (!url || !migrationUrl) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

type Transaction = Prisma.TransactionClient;

/** A student who owes Rs 5,000, and a payment of Rs 6,000. */
const withPayment = (
  work: (tx: Transaction, at: Classroom & { paymentId: string }) => Promise<void>,
) => {
  const tenantId = randomUUID();
  return inRollback(db, tenantId, async (tx) => {
    const at = await classroom(tx, tenantId);
    const { branchId, studentId, enrollmentId, userId: receivedBy } = at;
    const invoice = await tx.invoice.create({
      data: {
        ...{ tenantId, branchId, enrollmentId, invoiceNo: 'INV-0001', status: 'unpaid' },
        period: new Date('2026-05-01'),
        dueDate: new Date('2026-05-10'),
      },
    });
    await tx.invoiceItem.create({
      data: { tenantId, invoiceId: invoice.id, kind: 'fee', amountPaisa: 500_000n },
    });
    const amountPaisa = 600_000n;
    const { id } = await savePayment(
      tx,
      {
        ...{ tenantId, branchId, studentId, receivedBy, amountPaisa },
        provider: 'cash',
        paidOn: '2026-05-05',
      },
      sharePayment(amountPaisa, await openInvoices(tx, tenantId, [studentId])),
    );
    await work(tx, { ...at, paymentId: id });
  });
};

describe('a payment in the database', () => {
  it('equals its parts and the advance, and pays the invoice', async () => {
    await withPayment(async (tx, { tenantId, paymentId }) => {
      const where = { tenantId, paymentId };
      expect(await tx.paymentAllocation.findMany({ where })).toMatchObject([
        { amountPaisa: 500_000n },
      ]);
      expect(await tx.advanceEntry.findMany({ where })).toMatchObject([{ amountPaisa: 100_000n }]);
      expect(await tx.invoice.findFirst({ where: { tenantId } })).toMatchObject({ status: 'paid' });
      expect(await tx.payment.findFirst({ where: { tenantId } })).toMatchObject({
        receiptNo: 'REC-0001',
        receiptFileId: null,
      });
    });
  });

  it('cannot be deleted or edited by the application', async () => {
    await withPayment(async (tx) => {
      for (const statement of [
        'DELETE FROM payments',
        'DELETE FROM payment_allocations',
        'DELETE FROM idempotency_keys',
        'UPDATE payments SET amount_paisa = 1',
        "UPDATE payments SET receipt_no = 'REC-9'",
        "UPDATE payments SET paid_on = '2026-01-01'",
        'UPDATE payments SET received_by = gen_random_uuid()',
        'UPDATE payment_allocations SET amount_paisa = 1',
        'UPDATE advance_entries SET amount_paisa = 1',
        'TRUNCATE payments CASCADE',
      ]) {
        await refused(tx, statement, /permission denied/);
      }
      expect(await tx.payment.count({ where: { amountPaisa: 600_000n } })).toBe(1);
    });
  });

  it('cannot be emptied by the migration user either', async () => {
    const migrator = createPrismaClient(migrationUrl);
    /**
     * TRUNCATE locks many tables one after the other, and other tests use them at the same
     * moment. It gives up before PostgreSQL looks for a deadlock (1 second), then starts again.
     */
    const empty = (table: string) =>
      migrator
        .$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '800ms'`;
          await tx.$executeRawUnsafe(`TRUNCATE ${table} CASCADE`);
        })
        .then(
          () => 'emptied',
          (error: unknown) => String(error),
        );
    for (const table of [
      ...['payments', 'payment_allocations', 'advance_entries'],
      ...['payment_attempts', 'gateway_events'],
    ]) {
      let answer = await empty(table);
      while (answer.includes('lock timeout')) answer = await empty(table);
      expect(answer).toMatch(/cannot be changed or deleted/);
    }
    await migrator.$disconnect();
  }, 60_000);

  it('gets its PDF once', async () => {
    await withPayment(async (tx, { tenantId, paymentId: id }) => {
      const rules = { purpose: 'receipt', contentType: 'application/pdf', sizeBytes: 9 };
      const file = () => tx.file.create({ data: { tenantId, ...rules, status: 'ready' } });
      await tx.payment.updateMany({
        where: { tenantId, id },
        data: { receiptFileId: (await file()).id },
      });
      const { id: second } = await file();
      const replace = `UPDATE payments SET receipt_file_id = '${second}'`;
      await refused(tx, replace, /cannot be replaced/);
      await refused(tx, 'UPDATE payments SET receipt_file_id = NULL', /cannot be replaced/);
    });
  });

  it('never has the same receipt number twice, nothing or less', async () => {
    await withPayment(async (tx) => {
      const copy = (number: string, amount: string) =>
        `INSERT INTO payments (tenant_id, branch_id, student_id, provider, receipt_no,
           amount_paisa, paid_on, received_by)
         SELECT tenant_id, branch_id, student_id, provider, ${number}, ${amount}, paid_on,
           received_by FROM payments`;
      await refused(tx, copy('receipt_no', '5'), /receipt_no_key|already exists/);
      await refused(tx, copy("'REC-2'", '0'), /payments_amount_check/);
      await refused(
        tx,
        `INSERT INTO payment_allocations (tenant_id, payment_id, invoice_id, amount_paisa)
         SELECT tenant_id, payment_id, invoice_id, -5 FROM payment_allocations`,
        /payment_allocations_amount_check/,
      );
    });
  });
});
