import { Body, Controller, Get, Header, Inject, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type CreateFeePlan,
  createFeePlanSchema,
  type FeePlanListQuery,
  feePlanListQuerySchema,
  feePlanListSchema,
  feePlanSchema,
} from '@ims/contracts';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { FeePlansService } from './fee-plans.service.js';

@Controller('fee-plans')
@ApiCookieAuth()
@RequireFeature('fees')
export class FeePlansController {
  constructor(@Inject(FeePlansService) private readonly plans: FeePlansService) {}

  @Get()
  @RequirePermission('fee.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: feePlanListSchema })
  list(
    @Query({ schema: feePlanListQuerySchema }) query: FeePlanListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.plans.list(principal, access, query);
  }

  /** Fee rules are part of the setup of the institute. */
  @Post()
  @RequirePermission('institute.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: feePlanSchema })
  create(
    @Body({ schema: createFeePlanSchema }) body: CreateFeePlan,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.plans.create(principal, access, body);
  }
}
