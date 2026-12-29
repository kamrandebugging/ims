import { Controller, Get, Inject, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Health } from '@ims/contracts';
import { PrismaClient } from '@ims/db';

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(@Inject(PrismaClient) private readonly db: PrismaClient) {}

  /** The process is running. It does not check any other service. */
  @Get()
  live(): Health {
    return { status: 'ok', service: 'worker' };
  }

  /** The process can do its work: the database answers through PgBouncer. */
  @Get('ready')
  async ready(): Promise<Health> {
    try {
      await this.db.$queryRaw`SELECT 1`;
    } catch (error) {
      // The reason goes to the log only. It can contain server names.
      this.logger.warn(`Not ready: ${error instanceof Error ? error.message : 'unknown'}`);
      throw new ServiceUnavailableException('Not ready');
    }
    return this.live();
  }
}
