import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { PrismaClient } from '@ims/db';
import { fileKey, Storage, uploadKey } from '@ims/server';
import { type Job, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { ENV, type Env } from '../env.js';
import { closeWorker } from '../queue/close-worker.js';
import { instituteProcessor } from '../queue/institute-processor.js';
import { PdfPrinter } from '../receipts/pdf-printer.js';
import { RECEIPT_CREATE, receiptProcessor } from '../receipts/receipt-job.js';
import { importGivenUp, STUDENT_IMPORT, studentImportProcessor } from './student-import.js';

const payloadSchema = z.object({ fileId: z.uuid() });

/**
 * Removes a document whose form was never sent, or an Excel file that was only checked. The row says "removed" first, so a form
 * cannot take the file any more. Running it twice does the same as once.
 */
export const unusedFileProcessor = (db: PrismaClient, storage: Pick<Storage, 'remove'>) =>
  instituteProcessor(db, async (job) => {
    const { tenantId, type, payload } = job.data;
    const parsed = payloadSchema.safeParse(payload);
    if (type !== 'file.remove_if_unused' || !parsed.success) {
      throw new UnrecoverableError('This job is not known here.');
    }
    const id = parsed.data.fileId;
    const removed = await job.run(async (tx) => {
      await tx.file.updateMany({
        where: { tenantId, id, status: { in: ['pending', 'ready', 'refused'] } },
        data: { status: 'removed' },
      });
      return tx.file.findFirst({ where: { tenantId, id, status: 'removed' } });
    });
    if (!removed) return;
    await storage.remove(uploadKey(tenantId, id));
    await storage.remove(fileKey(tenantId, id));
  });

/** Each kind of job in the "documents" queue has its own processor. */
export function documentProcessor(
  db: PrismaClient,
  storage: Pick<Storage, 'read' | 'remove' | 'write'>,
  printer: Pick<PdfPrinter, 'print'>,
) {
  const remove = unusedFileProcessor(db, storage);
  const addStudents = studentImportProcessor(db);
  const makeReceipt = receiptProcessor(db, storage, printer);
  return (job: Pick<Job, 'data'>) => {
    const { type } = job.data as { type?: string };
    if (type === STUDENT_IMPORT) return addStudents(job);
    if (type === RECEIPT_CREATE) return makeReceipt(job);
    return remove(job);
  };
}

/** Takes the jobs of the "documents" queue. */
@Injectable()
export class DocumentWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(DocumentWorker.name);
  private worker: Worker | undefined;

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    @Inject(PdfPrinter) private readonly printer: PdfPrinter,
  ) {}

  onApplicationBootstrap(): void {
    const process = documentProcessor(this.db, new Storage(this.env), this.printer);
    this.worker = new Worker('documents', process, { connection: this.redis, concurrency: 5 });
    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Document job ${job?.id ?? 'unknown'} failed: ${error.message}`);
      if (!job) return;
      importGivenUp(this.db, job, error).catch((reason: unknown) => {
        this.logger.error(`The failed import could not be marked: ${String(reason)}`);
      });
    });
    this.worker.on('error', (error) => this.logger.warn(`Document queue: ${error.message}`));
  }

  async beforeApplicationShutdown(): Promise<void> {
    await closeWorker(this.worker, this.redis);
    // After the last job.
    await this.printer.close();
  }
}

@Module({ providers: [DocumentWorker, PdfPrinter] })
export class DocumentsModule {}
