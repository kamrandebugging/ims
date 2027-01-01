import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { addOutboxEvent, findActiveInstitutes, PrismaClient, withInstitute } from '@ims/db';
import { RECEIPT_CREATE } from '../receipts/receipt-job.js';

const FIRST_RUN = 90_000;
const EVERY = 60 * 60_000;
/** Older payments than this had their turn in the queue. */
const LATE_AFTER = 30 * 60_000;
const AT_ONCE = 200;

/**
 * Asks again for receipts that are missing, each hour, for example after storage was away for
 * longer than the queue tries. Making a receipt twice leaves one.
 */
@Injectable()
export class MissingReceipts implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(MissingReceipts.name);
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
    let asked = 0;
    const before = new Date(Date.now() - LATE_AFTER);
    try {
      for (const tenantId of await findActiveInstitutes(this.db)) {
        if (this.stopped) return;
        asked += await withInstitute(this.db, tenantId, async (tx) => {
          const late = await tx.payment.findMany({
            where: { tenantId, receiptFileId: null, createdAt: { lt: before } },
            orderBy: { id: 'asc' },
            take: AT_ONCE,
          });
          for (const { id: paymentId } of late) {
            await addOutboxEvent(tx, {
              queue: 'documents',
              type: RECEIPT_CREATE,
              tenantId,
              payload: { paymentId },
            });
          }
          return late.length;
        });
      }
    } catch (error) {
      // The next hour tries again.
      this.logger.warn(`Missing receipts not asked for: ${(error as Error).message}`);
    }
    if (asked > 0) this.logger.warn(`Asked again for ${asked} missing receipts.`);
  }

  private schedule(after: number): void {
    this.timer = setTimeout(() => {
      this.running = this.run().finally(() => {
        if (!this.stopped) this.schedule(EVERY);
      });
    }, after);
  }
}
