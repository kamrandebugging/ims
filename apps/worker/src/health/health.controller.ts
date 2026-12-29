import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  /** The process is running. It does not check any other service. */
  @Get()
  live() {
    return { status: 'ok', service: 'worker' };
  }
}
