import { Body, Controller, Get, Header, Inject, Param, Put } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import {
  gatewayListSchema,
  gatewayNameSchema,
  gatewaySchema,
  type SaveMerchantAccount,
  saveMerchantAccountSchema,
} from '@ims/contracts';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
  RequiresRecentPassword,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { MerchantAccountsService } from './merchant-accounts.service.js';

@Controller('merchant-accounts')
@ApiCookieAuth()
@RequireFeature('online_payments')
@RequirePermission('institute.manage')
export class MerchantAccountsController {
  constructor(
    @Inject(MerchantAccountsService) private readonly accounts: MerchantAccountsService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: gatewayListSchema })
  list(@CurrentPrincipal() principal: Principal, @CurrentAccess() access: RequestAccess) {
    return this.accounts.list(principal, access);
  }

  /** The money of the parents goes to this account, so the password is asked again. */
  @Put(':gateway')
  @RequiresRecentPassword()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: gatewaySchema })
  save(
    @Param('gateway', { schema: gatewayNameSchema }) gateway: string,
    @Body({ schema: saveMerchantAccountSchema }) body: SaveMerchantAccount,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.accounts.save(principal, access, gateway, body);
  }
}
