import { FILE_RULES } from '@ims/contracts';
import type { PrismaClient } from '@ims/db';
import { fileKey, type Storage } from '@ims/server';
import { UnrecoverableError } from 'bullmq';
import { z } from 'zod';
import { instituteProcessor } from '../queue/institute-processor.js';
import type { PdfPrinter } from './pdf-printer.js';
import { readReceipt, receiptHtml } from './receipt-html.js';

export const RECEIPT_CREATE = 'receipt.create';
const payloadSchema = z.object({ paymentId: z.uuid() });

/**
 * Makes the PDF of a payment and stores it in private storage. The file has the id of the
 * payment, so running it twice, also at the same moment, leaves one file.
 */
export const receiptProcessor = (
  db: PrismaClient,
  storage: Pick<Storage, 'read' | 'write'>,
  printer: Pick<PdfPrinter, 'print'>,
) =>
  instituteProcessor(db, async (job) => {
    const { tenantId } = job.data;
    const parsed = payloadSchema.safeParse(job.data.payload);
    if (!parsed.success) throw new UnrecoverableError('This job names no payment.');
    const { paymentId: id } = parsed.data;
    const found = await job.run(async (tx) => {
      const waiting = await tx.payment.findFirst({ where: { tenantId, id, receiptFileId: null } });
      if (!waiting) return null;
      const settings = await tx.tenantSettings.findFirst({ where: { tenantId } });
      const logoId = settings?.logoFileId;
      return {
        receipt: (await readReceipt(tx, tenantId, id))!,
        logo: logoId ? await tx.file.findFirst({ where: { tenantId, id: logoId } }) : null,
      };
    });
    if (!found) return;
    const content =
      found.logo &&
      (await storage.read(fileKey(tenantId, found.logo.id), FILE_RULES.logo.maxBytes));
    const logo = content ? { contentType: found.logo!.contentType, content } : null;
    const pdf = await printer.print(receiptHtml(found.receipt, logo));
    const contentType = 'application/pdf';
    await storage.write(fileKey(tenantId, id), pdf, contentType);
    await job.run(async (tx) => {
      const sizeBytes = pdf.length;
      await tx.file.createMany({
        data: [{ id, tenantId, purpose: 'receipt', contentType, sizeBytes, status: 'ready' }],
        skipDuplicates: true,
      });
      await tx.payment.updateMany({
        where: { tenantId, id, receiptFileId: null },
        data: { receiptFileId: id },
      });
    });
  });
