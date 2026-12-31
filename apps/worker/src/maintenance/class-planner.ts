import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { today } from '@ims/contracts';
import {
  findActiveInstitutes,
  lockInstitute,
  planClasses,
  PrismaClient,
  withInstitute,
} from '@ims/db';

const FIRST_RUN = 30_000;
const EVERY = 60 * 60_000;

/**
 * Plans the classes of the next two weeks for every institute, each hour. A run after a
 * long stop catches up by itself. Several workers can do it at once.
 */
@Injectable()
export class ClassPlanner implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(ClassPlanner.name);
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
    let made = 0;
    const institutes = await findActiveInstitutes(this.db).catch((error: Error) => {
      // The next hour tries again.
      this.logger.warn(`Classes not planned: ${error.message}`);
      return [];
    });
    for (const tenantId of institutes) {
      if (this.stopped) return;
      try {
        made += await withInstitute(this.db, tenantId, async (tx) => {
          await lockInstitute(tx, tenantId);
          return planClasses(tx, tenantId, today());
        });
      } catch (error) {
        // One institute never stops the others.
        this.logger.error(`Classes of ${tenantId} not planned: ${(error as Error).message}`);
      }
    }
    if (made > 0) this.logger.log(`Planned ${made} classes.`);
  }

  private schedule(after: number): void {
    this.timer = setTimeout(() => {
      this.running = this.run().finally(() => {
        if (!this.stopped) this.schedule(EVERY);
      });
    }, after);
  }
}
