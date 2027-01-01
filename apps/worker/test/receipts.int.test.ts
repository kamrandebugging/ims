import {
  createPrismaClient,
  openInvoices,
  type PrismaClient,
  savePayment,
  sharePayment,
  withInstitute,
} from '@ims/db';
import { fileKey, Storage } from '@ims/server';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { readEnv } from '../src/env.js';
import { DocumentWorker } from '../src/files/unused-files.js';
import { JobPublisher } from '../src/queue/job-publisher.js';
import { PdfPrinter } from '../src/receipts/pdf-printer.js';

const env = readEnv();
// Its own database number, so the test never touches the jobs of a running app.
const redis = new Redis(env.QUEUE_REDIS_URL, { maxRetriesPerRequest: null, db: 8 });
const queue = new Queue('documents', { connection: redis });
const publisher = new JobPublisher(redis);
const storage = new Storage(env);
const tenantId = randomUUID();
let db: PrismaClient;
let worker: DocumentWorker;

beforeAll(async () => {
  db = createPrismaClient(env.DATABASE_URL);
  await redis.flushdb();
  worker = new DocumentWorker(db, redis, env, new PdfPrinter(env));
  worker.onApplicationBootstrap();
});

afterAll(async () => {
  await worker.beforeApplicationShutdown();
  await publisher.onModuleDestroy();
  await queue.close();
  redis.disconnect();
  await db.$disconnect();
  // The browser also has to stop.
}, 30_000);

/** A student with an Urdu name owes Rs 5,000 and pays Rs 6,200.50. */
const takeCash = () =>
  withInstitute(db, tenantId, async (tx) => {
    const slug = `test-${tenantId}`;
    await tx.tenant.create({
      data: { id: tenantId, name: 'Roshni Academy', slug, type: 'school' },
    });
    const { id: branchId } = await tx.branch.create({ data: { tenantId, name: 'مین کیمپس' } });
    const email = `receipt-${randomUUID()}@example.test`;
    const { id: receivedBy } = await tx.user.create({ data: { name: 'Sana Ahmed', email } });
    const { id: courseId } = await tx.course.create({ data: { tenantId, name: 'Physics' } });
    const dates = { startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31') };
    const { id: academicSessionId } = await tx.academicSession.create({
      data: { tenantId, name: 'Now', ...dates },
    });
    const batch = await tx.batch.create({
      data: {
        ...{ tenantId, branchId, courseId, academicSessionId },
        ...{ kind: 'batch', name: 'Morning', capacity: 30 },
      },
    });
    const { id: studentId } = await tx.student.create({
      data: {
        ...{ tenantId, branchId, studentNo: 'A-0001', name: 'علی رضا' },
        dateOfBirth: new Date('2012-01-01'),
      },
    });
    const { id: enrollmentId } = await tx.enrollment.create({
      data: { tenantId, studentId, batchId: batch.id, startedOn: dates.startDate },
    });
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
    const amountPaisa = 620_050n;
    return savePayment(
      tx,
      {
        ...{ tenantId, branchId, studentId, receivedBy, amountPaisa },
        provider: 'cash',
        paidOn: '2026-05-05',
      },
      sharePayment(amountPaisa, await openInvoices(tx, tenantId, [studentId])),
    );
  });

it('makes one PDF for a payment, also when the job comes twice', async () => {
  const { id: paymentId } = await takeCash();
  const job = () => ({
    eventId: randomUUID(),
    type: 'receipt.create',
    tenantId,
    payload: { paymentId },
  });
  await Promise.all([publisher.publish('documents', job()), publisher.publish('documents', job())]);
  await vi.waitFor(async () => expect(await queue.getCompletedCount()).toBe(2), {
    timeout: 40_000,
  });
  const { files, payment } = await withInstitute(db, tenantId, async (tx) => ({
    files: await tx.file.findMany({ where: { tenantId } }),
    payment: await tx.payment.findFirst({ where: { tenantId } }),
  }));
  expect(files).toMatchObject([
    { id: paymentId, purpose: 'receipt', contentType: 'application/pdf', status: 'ready' },
  ]);
  expect(payment!.receiptFileId).toBe(paymentId);

  const pdf = (await storage.read(fileKey(tenantId, paymentId), 5_000_000))!;
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  // Nobody gets it without a signed link.
  const open = await fetch(`${env.R2_ENDPOINT}/${env.R2_BUCKET}/${fileKey(tenantId, paymentId)}`);
  expect(open.status).toBe(403);
  // To look at it: RECEIPT_COPY=receipt.pdf pnpm test:integration
  if (process.env['RECEIPT_COPY']) writeFileSync(process.env['RECEIPT_COPY'], pdf);
}, 60_000);
