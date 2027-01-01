import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { PrismaClient } from '@ims/db';
import { createProviders, MerchantKeys, PaymentProviders } from '@ims/server';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../env.js';
import { closeWorker } from '../queue/close-worker.js';
import { paymentProcessor } from './payment-job.js';

/** Takes the jobs of the "payments" queue. */
@Injectable()
export class PaymentWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(PaymentWorker.name);
  private worker: Worker | undefined;

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Redis) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    @Inject(PaymentProviders) private readonly providers: PaymentProviders,
  ) {}

  onApplicationBootstrap(): void {
    const keys = new MerchantKeys(this.env.PAYMENT_SECRET);
    const process = paymentProcessor(this.db, this.providers, keys);
    this.worker = new Worker('payments', process, { connection: this.redis, concurrency: 5 });
    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Payment job ${job?.id ?? 'unknown'} not done yet: ${error.message}`);
    });
    this.worker.on('error', (error) => this.logger.warn(`Payment queue: ${error.message}`));
  }

  async beforeApplicationShutdown(): Promise<void> {
    await closeWorker(this.worker, this.redis);
  }
}

@Module({
  providers: [
    PaymentWorker,
    { provide: PaymentProviders, inject: [ENV], useFactory: (env: Env) => createProviders(env) },
  ],
})
export class PaymentsModule {}
