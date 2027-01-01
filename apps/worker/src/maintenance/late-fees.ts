import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { today } from '@ims/contracts';
import {
  addLateFee,
  findActiveInstitutes,
  findLateInvoices,
  PrismaClient,
  withInstitute,
} from '@ims/db';

const FIRST_RUN = 45_000;
const EVERY = 60 * 60_000;

/**
 * Adds the late fee to every invoice whose day has come, each hour. The day is the one in
 * Pakistan. A run after a long stop catches up by itself. Several workers can do it at once.
 */
@Injectable()
export class LateFees implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(LateFees.name);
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
    let added = 0;
    const day = today();
    const institutes = await findActiveInstitutes(this.db).catch((error: Error) => {
      // The next hour tries again.
      this.logger.warn(`Late fees not added: ${error.message}`);
      return [];
    });
    for (const tenantId of institutes) {
      if (this.stopped) return;
      try {
        const late = await withInstitute(this.db, tenantId, (tx) =>
          findLateInvoices(tx, tenantId, day),
        );
        // One short transaction for each, so a payment never waits long.
        for (const id of late) {
          if (this.stopped) return;
          const done = await withInstitute(this.db, tenantId, (tx) =>
            addLateFee(tx, tenantId, id, day),
          );
          if (done) added += 1;
        }
      } catch (error) {
        // One institute never stops the others.
        this.logger.error(`Late fees of ${tenantId} not added: ${(error as Error).message}`);
      }
    }
    if (added > 0) this.logger.log(`Added ${added} late fees.`);
  }

  private schedule(after: number): void {
    this.timer = setTimeout(() => {
      this.running = this.run().finally(() => {
        if (!this.stopped) this.schedule(EVERY);
      });
    }, after);
  }
}
