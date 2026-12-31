import { Body, Controller, Get, Header, Inject, Patch } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import { instituteSchema, type UpdateInstitute, updateInstituteSchema } from '@ims/contracts';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { InstituteService } from './institute.service.js';

@Controller('institute')
@RequirePermission('institute.manage')
@ApiCookieAuth()
export class InstituteController {
  constructor(@Inject(InstituteService) private readonly institutes: InstituteService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: instituteSchema })
  get(@CurrentPrincipal() principal: Principal) {
    return this.institutes.get(principal);
  }

  @Patch()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: instituteSchema })
  update(
    @Body({ schema: updateInstituteSchema }) body: UpdateInstitute,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.institutes.update(principal, access, body);
  }
}
