import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type ApproveDiscount,
  approveDiscountSchema,
  type CreateDiscount,
  createDiscountSchema,
  type DiscountListQuery,
  discountListQuerySchema,
  discountListSchema,
  discountSchema,
  type RejectDiscount,
  rejectDiscountSchema,
} from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { DiscountsService } from './discounts.service.js';

@Controller('discounts')
@ApiCookieAuth()
@RequireFeature('fees')
export class DiscountsController {
  constructor(@Inject(DiscountsService) private readonly discounts: DiscountsService) {}

  @Get()
  @RequirePermission('fee.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: discountListSchema })
  list(
    @Query({ schema: discountListQuerySchema }) query: DiscountListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.discounts.list(principal, access, query);
  }

  /** Pending, unless the person may approve it too. */
  @Post()
  @RequirePermission('discount.request')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: discountSchema })
  create(
    @Body({ schema: createDiscountSchema }) body: CreateDiscount,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.discounts.create(principal, access, body);
  }

  @Post(':id/approve')
  @RequirePermission('discount.create')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: discountSchema })
  approve(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: approveDiscountSchema }) { note }: ApproveDiscount,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.discounts.decide(principal, access, id, 'approved', note ?? null);
  }

  @Post(':id/reject')
  @RequirePermission('discount.create')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: discountSchema })
  reject(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: rejectDiscountSchema }) { note }: RejectDiscount,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.discounts.decide(principal, access, id, 'rejected', note);
  }

  /** The discount stops today, for example after a transfer. A new one needs an approval. */
  @Post(':id/end')
  @RequirePermission('discount.create')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: discountSchema })
  end(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.discounts.end(principal, access, id);
  }
}
