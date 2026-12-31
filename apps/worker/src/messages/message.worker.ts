import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { PrismaClient } from '@ims/db';
import { deriveKey } from '@ims/server';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../env.js';
import { closeWorker } from '../queue/close-worker.js';
import { messageProcessor } from './message-processor.js';
import { MockMessageProvider } from './message-provider.js';

/** Takes the jobs of the "messages" queue, when a provider is set. */
@Injectable()
export class MessageWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(MessageWorker.name);
  private worker: Worker | undefined;

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.MESSAGE_PROVIDER !== 'mock') {
      this.logger.warn('No message provider is set, so queued messages wait.');
      return;
    }
    const process = messageProcessor(
      this.db,
      this.redis,
      new MockMessageProvider(this.redis),
      deriveKey(this.env.MESSAGE_SECRET, 'message'),
    );
    this.worker = new Worker('messages', process, { connection: this.redis, concurrency: 10 });
    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Message job ${job?.id ?? 'unknown'} failed: ${error.message}`);
    });
    this.worker.on('error', (error) => this.logger.warn(`Message queue: ${error.message}`));
  }

  async beforeApplicationShutdown(): Promise<void> {
    await closeWorker(this.worker, this.redis);
  }
}
