import { Controller, Get, Header, Inject, Param } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import { applicationSchema } from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { ApplicationsService } from './applications.service.js';

@Controller('applications')
@RequirePermission('student.manage')
@RequireFeature('admissions')
@ApiCookieAuth()
export class ApplicationsController {
  constructor(@Inject(ApplicationsService) private readonly applications: ApplicationsService) {}

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: applicationSchema })
  get(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.applications.get(principal, access, id);
  }
}
