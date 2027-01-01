import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { type Message, today } from '@ims/contracts';
import {
  addOutboxEvent,
  checkMoney,
  findActiveInstitutes,
  type MoneyCheckResult,
  type Prisma,
  PrismaClient,
  recordAudit,
  withInstitute,
} from '@ims/db';
import { deriveKey, seal } from '@ims/server';
import { ENV, type Env } from '../env.js';

const FIRST_RUN = 75_000;
const EVERY = 60 * 60_000;
/** A large institute adds up a few years of payments. */
const TIMEOUT = 60_000;

/**
 * Compares the money of every institute once a day, soon after midnight in Pakistan, and
 * tells the owner and the accountants when something does not match. A worker that was off
 * does it when it starts. Several workers can ask at once: the day has one result.
 */
@Injectable()
export class MoneyChecks implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(MoneyChecks.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private stopped = false;
  private readonly key: Buffer;

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(ENV) env: Pick<Env, 'MESSAGE_SECRET'>,
  ) {
    this.key = deriveKey(env.MESSAGE_SECRET, 'message');
  }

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
      // The next hour tries again.
      this.logger.warn(`Money not checked: ${error.message}`);
      return [];
    });
    for (const tenantId of institutes) {
      if (this.stopped) return;
      try {
        await this.check(tenantId, day);
      } catch (error) {
        // One institute never stops the others.
        this.logger.error(`Money of ${tenantId} not checked: ${(error as Error).message}`);
      }
    }
  }

  /** The result and the messages about it are saved together. */
  async check(tenantId: string, day: string): Promise<void> {
    await withInstitute(
      this.db,
      tenantId,
      async (tx) => {
        const results = await checkMoney(tx, tenantId, day);
        const wrong = results?.filter(({ differences }) => differences > 0) ?? [];
        if (wrong.length === 0) return;
        const count = wrong.reduce((sum, { differences }) => sum + differences, 0);
        this.logger.error(`Money of ${tenantId} does not match: ${count} differences on ${day}.`);
        await recordAudit(tx, {
          tenantId,
          actor: { type: 'worker' },
          action: 'money_check.difference',
          recordType: 'money_check',
          recordId: tenantId,
          after: { day, branches: wrong },
        });
        await this.tell(tx, tenantId, day, wrong);
      },
      { timeout: TIMEOUT },
    );
  }

  /** Each owner and accountant hears about the branches that they see. */
  private async tell(
    tx: Prisma.TransactionClient,
    tenantId: string,
    day: string,
    wrong: MoneyCheckResult[],
  ): Promise<void> {
    const members = await tx.membership.findMany({
      where: { tenantId, status: 'active', role: { in: ['owner', 'accountant'] } },
      select: {
        allBranches: true,
        branches: { select: { branchId: true } },
        user: { select: { phone: true, email: true } },
      },
    });
    for (const { allBranches, branches, user } of members) {
      const seen = wrong.filter(
        ({ branchId }) => allBranches || branches.some((one) => one.branchId === branchId),
      );
      const { phone, email } = user;
      const to = phone ? { phone } : email ? { email } : null;
      if (!to || seen.length === 0) continue;
      const count = seen.reduce((sum, { differences }) => sum + differences, 0);
      const message: Message = {
        to,
        ...(phone && email && { fallback: email }),
        template: 'money_difference',
        values: { day, count: String(count) },
      };
      await addOutboxEvent(tx, {
        queue: 'messages',
        type: 'money.difference',
        tenantId,
        payload: { sealed: seal(this.key, JSON.stringify(message)) },
      });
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
