import { Controller, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { gatewayNameSchema } from '@ims/contracts';
import { z } from 'zod';
import { SignedWebhook } from '../session/decorators.js';
import { CallbackGuard, CallbacksService, type CheckedCallback } from './callbacks.service.js';

const receivedSchema = z.object({ status: z.literal('received') });

/** What the payment gateways call. The answer is quick, and the work is done in the queue. */
@Controller('webhooks/payments')
export class CallbacksController {
  constructor(@Inject(CallbacksService) private readonly callbacks: CallbacksService) {}

  @Post(':provider')
  @SignedWebhook(CallbackGuard)
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: receivedSchema })
  async receive(
    @Param('provider', { schema: gatewayNameSchema }) _provider: string,
    @Req() request: { callback: CheckedCallback },
  ) {
    await this.callbacks.save(request.callback);
    return { status: 'received' };
  }
}
