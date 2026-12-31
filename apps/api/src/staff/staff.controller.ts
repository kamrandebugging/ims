import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import {
  type StaffBranches,
  staffBranchesSchema,
  type StaffListQuery,
  staffListQuerySchema,
  staffListSchema,
  type StaffRole,
  staffRemovedSchema,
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

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: staffListSchema })
  list(
    @Query({ schema: staffListQuerySchema }) query: StaffListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.staff.list(principal, access, query);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: staffSchema })
  get(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.staff.get(principal, access, id);
  }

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

  @Delete(':id')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: staffRemovedSchema })
  async remove(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    await this.staff.remove(principal, access, id);
    return { status: 'removed' as const };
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
