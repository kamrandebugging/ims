import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { deleteOldLoginData, PrismaClient } from '@ims/db';
import { ClassPlanner } from './class-planner.js';
import { LateFees } from './late-fees.js';
import { MoneyChecks } from './money-checks.js';
import { MissingReceipts } from './missing-receipts.js';

const FIRST_RUN = 60_000;
const EVERY = 60 * 60_000;

/** Deletes old login codes every hour. Several workers can do it at once. */
@Injectable()
export class LoginCleanup implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(LoginCleanup.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();

  constructor(@Inject(PrismaClient) private readonly db: PrismaClient) {}

  onApplicationBootstrap(): void {
    this.schedule(FIRST_RUN);
  }

  async beforeApplicationShutdown(): Promise<void> {
    clearTimeout(this.timer);
    await this.running;
  }

  async run(): Promise<void> {
    try {
      const count = await deleteOldLoginData(this.db);
      if (count > 0) this.logger.log(`Deleted ${count} old login records.`);
    } catch (error) {
      // The next hour tries again.
      this.logger.warn(`Old login records not deleted: ${(error as Error).message}`);
    }
  }

  private schedule(after: number): void {
    this.timer = setTimeout(() => {
      this.running = this.run();
      this.schedule(EVERY);
    }, after);
  }
}

@Module({ providers: [LoginCleanup, ClassPlanner, LateFees, MissingReceipts, MoneyChecks] })
export class MaintenanceModule {}
