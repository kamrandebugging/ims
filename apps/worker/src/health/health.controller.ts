import { Controller, Get, Inject, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Health } from '@ims/contracts';
import { PrismaClient } from '@ims/db';
import { Redis } from 'ioredis';

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Redis) private readonly queueRedis: Redis,
  ) {}

  /** The process is running. It does not check any other service. */
  @Get()
  live(): Health {
    return { status: 'ok', service: 'worker' };
  }

  /** The process can do its work: the database and redis-queue answer. */
  @Get('ready')
  async ready(): Promise<Health> {
    try {
      // While Redis is away, a ping would wait for it instead of failing.
      if (this.queueRedis.status !== 'ready') throw new Error('redis-queue is not connected');
      await this.queueRedis.ping();
      await this.db.$queryRaw`SELECT 1`;
    } catch (error) {
      // The reason goes to the log only. It can contain server names.
      this.logger.warn(`Not ready: ${error instanceof Error ? error.message : 'unknown'}`);
      throw new ServiceUnavailableException('Not ready');
    }
    return this.live();
  }
}
