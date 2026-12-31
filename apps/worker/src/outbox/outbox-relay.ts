import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { QueueName } from '@ims/contracts';
import { PrismaClient } from '@ims/db';
import { LogContext } from '@ims/server';
import { Redis } from 'ioredis';
import { ZodError } from 'zod';
import { JobPublisher } from '../queue/job-publisher.js';

/** The most events sent in one round. A full round is followed by the next one at once. */
export const BATCH_SIZE = 100;
const PAUSE = 1_000;
const PAUSE_AFTER_ERROR = 5_000;
const PUBLISH_LIMIT = 5_000;

interface WaitingEvent {
  id: string;
  tenantId: string;
  queue: QueueName;
  type: string;
  payload: Record<string, unknown>;
  requestId: string | null;
}

/**
 * Sends the events of the outbox to their queues, oldest first. An event is marked as
 * sent only after Redis has taken it, so it is never lost. If the worker stops between
 * those two steps the event is sent again, and the queue ignores it because the job id
 * is the event id. Several workers can run: each takes rows the others have not locked.
 */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(OutboxRelay.name);
  private timer: NodeJS.Timeout | undefined;
  private round: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(JobPublisher) private readonly publisher: JobPublisher,
    @Inject(LogContext) private readonly context: LogContext,
  ) {}

  onApplicationBootstrap(): void {
    this.schedule(PAUSE);
  }

  /** Lets the running round finish before the database connection is closed. */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.round;
  }

  /** Sends one round of waiting events and returns how many were sent. */
  async sendWaiting(): Promise<number> {
    // While Redis is away the events stay where they are.
    if (this.redis.status !== 'ready') return 0;

    return this.db.$transaction(
      async (tx) => {
        // The only place that reads the events of every institute. It ends with the
        // transaction.
        await tx.$executeRaw`SET LOCAL ROLE ims_relay`;
        const events = await tx.$queryRaw<WaitingEvent[]>`
          SELECT id, tenant_id AS "tenantId", queue, type, payload, request_id AS "requestId"
          FROM outbox_events
          WHERE published_at IS NULL AND failed_at IS NULL
          ORDER BY created_at, id
          LIMIT ${BATCH_SIZE}
          FOR UPDATE SKIP LOCKED`;

        const sent: string[] = [];
        const refused: string[] = [];
        for (const event of events) {
          try {
            await this.send(event);
            sent.push(event.id);
          } catch (error) {
            if (error instanceof ZodError) {
              // It can never become a job, so it must not stop the events behind it.
              this.logger.error(`Event ${event.id} is not a valid job: ${error.message}`);
              refused.push(event.id);
              continue;
            }
            // Redis is in trouble. The rest of the round waits.
            this.logger.warn(`Event ${event.id} was not sent: ${(error as Error).message}`);
            break;
          }
        }

        const now = new Date();
        if (sent.length > 0) {
          await tx.outboxEvent.updateMany({
            where: { id: { in: sent } },
            data: { publishedAt: now },
          });
        }
        if (refused.length > 0) {
          await tx.outboxEvent.updateMany({
            where: { id: { in: refused } },
            data: { failedAt: now },
          });
        }
        return sent.length;
      },
      { timeout: 30_000 },
    );
  }

  private async send({ id, queue, tenantId, type, payload, requestId }: WaitingEvent) {
    const request = requestId ? { requestId } : {};
    let timer: NodeJS.Timeout | undefined;
    const tooLate = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Redis did not answer in time')), PUBLISH_LIMIT);
    });
    const job = { eventId: id, tenantId, type, payload, ...request };
    try {
      await Promise.race([this.publisher.publish(queue, job), tooLate]);
    } finally {
      clearTimeout(timer);
    }
    // The request number stays on the line, so one request can be followed to here.
    this.context.run({ ...request, tenantId, jobId: id }, () => {
      this.logger.log(`Event ${type} sent to the ${queue} queue`);
    });
  }

  private schedule(pause: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.round = this.sendWaiting().then(
        (sent) => this.schedule(sent === BATCH_SIZE ? 0 : PAUSE),
        (error: Error) => {
          this.logger.warn(`Outbox not read: ${error.message}`);
          this.schedule(PAUSE_AFTER_ERROR);
        },
      );
    }, pause).unref();
  }
}
