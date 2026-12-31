import { Body, Controller, Header, Inject, Param, Put } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import {
  type StaffBranches,
  staffBranchesSchema,
  type StaffRole,
  staffRoleSchema,
  staffSchema,
} from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequirePermission,
  RequiresRecentPassword,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { StaffService } from './staff.service.js';

@Controller('staff')
@RequirePermission('staff.manage')
@ApiCookieAuth()
export class StaffController {
  constructor(@Inject(StaffService) private readonly staff: StaffService) {}

  @Put(':id/branches')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: staffSchema })
  setBranches(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: staffBranchesSchema }) body: StaffBranches,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.staff.setBranches(principal, access, id, body);
  }

  @Put(':id/role')
  @RequiresRecentPassword()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: staffSchema })
  setRole(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: staffRoleSchema }) body: StaffRole,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.staff.setRole(principal, access, id, body);
  }
}
