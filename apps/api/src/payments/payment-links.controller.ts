import { Controller, Delete, Header, Inject, Param, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { paymentLinkCancelledSchema, paymentLinkSchema } from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { PaymentLinksService } from './payment-links.service.js';

/** For the people who take the money of the branch. */
@Controller('invoices/:id/payment-links')
@ApiCookieAuth()
@RequireFeature('online_payments')
@RequirePermission('cash.create')
export class PaymentLinksController {
  constructor(@Inject(PaymentLinksService) private readonly links: PaymentLinksService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: paymentLinkSchema })
  create(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.links.create(principal, access, id);
  }

  @Delete(':linkId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: paymentLinkCancelledSchema })
  cancel(
    @Param('id', { schema: z.uuid() }) id: string,
    @Param('linkId', { schema: z.uuid() }) linkId: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.links.cancel(principal, access, id, linkId);
  }
}
