import { Controller, Get } from '@nestjs/common';
import type { Health } from '@ims/contracts';

@Controller('health')
export class HealthController {
  /** The process is running. It does not check any other service. */
  @Get()
  live(): Health {
    return { status: 'ok', service: 'worker' };
  }
}
