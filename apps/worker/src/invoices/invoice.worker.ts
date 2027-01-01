import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { today } from '@ims/contracts';
import { findActiveInstitutes, PrismaClient, startDailyInvoices, withInstitute } from '@ims/db';
import { deriveKey } from '@ims/server';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../env.js';
import { closeWorker } from '../queue/close-worker.js';
import { invoiceProcessor, invoicesGivenUp } from './invoice-job.js';

const FIRST_RUN = 20_000;
/** Short, so the invoices are there soon after midnight. */
const EVERY = 10 * 60_000;

/**
 * Starts the invoices of each institute on its invoice day, and on the days after it for
 * students who joined. The day is the one in Pakistan. A start that was missed is made up
 * for at the next look.
 */
@Injectable()
export class InvoicePlanner implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(InvoicePlanner.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(@Inject(PrismaClient) private readonly db: PrismaClient) {}

  onApplicationBootstrap(): void {
    this.schedule(FIRST_RUN);
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  async run(): Promise<void> {
    const day = today();
    const institutes = await findActiveInstitutes(this.db).catch((error: Error) => {
      // The next look tries again.
      this.logger.warn(`Invoices not started: ${error.message}`);
      return [];
    });
    for (const tenantId of institutes) {
      if (this.stopped) return;
      try {
        const started = await withInstitute(this.db, tenantId, (tx) =>
          startDailyInvoices(tx, tenantId, day),
        );
        if (started) this.logger.log(`Started the invoices of ${tenantId} for ${day}.`);
      } catch (error) {
        // One institute never stops the others.
        this.logger.error(`Invoices of ${tenantId} not started: ${(error as Error).message}`);
      }
    }
  }

  private schedule(after: number): void {
    this.timer = setTimeout(() => {
      this.running = this.run().finally(() => {
        if (!this.stopped) this.schedule(EVERY);
      });
    }, after);
  }
}

/** Takes the jobs of the "scheduled" queue. */
@Injectable()
export class InvoiceWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(InvoiceWorker.name);
  private worker: Worker | undefined;

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    const process = invoiceProcessor(this.db, deriveKey(this.env.MESSAGE_SECRET, 'message'));
    this.worker = new Worker('scheduled', process, { connection: this.redis, concurrency: 3 });
    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Invoice job ${job?.id ?? 'unknown'} failed: ${error.message}`);
      invoicesGivenUp(this.db, job?.data).catch((reason: unknown) => {
        this.logger.error(`The failed job could not be marked: ${String(reason)}`);
      });
    });
    this.worker.on('error', (error) => this.logger.warn(`Scheduled queue: ${error.message}`));
  }

  async beforeApplicationShutdown(): Promise<void> {
    await closeWorker(this.worker, this.redis);
  }
}

@Module({ providers: [InvoicePlanner, InvoiceWorker] })
export class InvoicesModule {}
