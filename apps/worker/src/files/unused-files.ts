import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { JobData } from '@ims/contracts';
import { PrismaClient } from '@ims/db';
import { fileKey, Storage, uploadKey } from '@ims/server';
import { type Job, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';
import { ENV, type Env } from '../env.js';
import { closeWorker } from '../queue/close-worker.js';
import { instituteProcessor } from '../queue/institute-processor.js';
import { importFailed, STUDENT_IMPORT, studentImportProcessor } from './student-import.js';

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

/** Takes the jobs of the "documents" queue. */
@Injectable()
export class DocumentWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(DocumentWorker.name);
  private worker: Worker | undefined;

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    const remove = unusedFileProcessor(this.db, new Storage(this.env));
    const addStudents = studentImportProcessor(this.db);
    const process = (job: Job) =>
      (job.data as { type?: string }).type === STUDENT_IMPORT ? addStudents(job) : remove(job);
    this.worker = new Worker('documents', process, { connection: this.redis, concurrency: 5 });
    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Document job ${job?.id ?? 'unknown'} failed: ${error.message}`);
      if (job) void this.giveUp(job, error);
    });
    this.worker.on('error', (error) => this.logger.warn(`Document queue: ${error.message}`));
  }

  /** Tells the person who waits for an import, when no retry is left. */
  private async giveUp(job: Job, error: Error): Promise<void> {
    const { type, tenantId, payload } = job.data as JobData;
    const last =
      error instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!last || type !== STUDENT_IMPORT) return;
    await importFailed(this.db, tenantId, String(payload['jobId'])).catch((reason: unknown) => {
      this.logger.error(`The failed import could not be marked: ${String(reason)}`);
    });
  }

  async beforeApplicationShutdown(): Promise<void> {
    await closeWorker(this.worker, this.redis);
  }
}

@Module({ providers: [DocumentWorker] })
export class DocumentsModule {}
