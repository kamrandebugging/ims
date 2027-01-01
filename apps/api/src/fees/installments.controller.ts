import { Body, Controller, Get, Header, Inject, Param, Put } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import { installmentsSchema, type SetInstallments, setInstallmentsSchema } from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { InstallmentsService } from './installments.service.js';

@Controller('enrollments/:id/installments')
@ApiCookieAuth()
@RequireFeature('installments')
export class InstallmentsController {
  constructor(@Inject(InstallmentsService) private readonly installments: InstallmentsService) {}

  @Get()
  @RequirePermission('fee.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: installmentsSchema })
  get(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.installments.get(principal, access, id);
  }

  @Put()
  @RequirePermission('institute.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: installmentsSchema })
  set(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: setInstallmentsSchema }) body: SetInstallments,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.installments.set(principal, access, id, body);
  }
}
