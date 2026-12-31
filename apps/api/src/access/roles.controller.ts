import { Body, Controller, Get, Header, Inject, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  createRoleSchema,
  roleListQuerySchema,
  roleListSchema,
  roleSchema,
  type CreateRole,
  type RoleListQuery,
} from '@ims/contracts';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequirePermission,
  RequiresRecentPassword,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { RolesService } from './roles.service.js';

@Controller('roles')
export class RolesController {
  constructor(@Inject(RolesService) private readonly roles: RolesService) {}

  @Get()
  @RequirePermission('staff.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCookieAuth()
  @ApiOkResponse({ standardSchema: roleListSchema })
  list(
    @Query({ schema: roleListQuerySchema }) query: RoleListQuery,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.roles.list(principal, query);
  }

  /** A role change, so the password is asked again. */
  @Post()
  @RequirePermission('staff.manage')
  @RequiresRecentPassword()
  @Header('Cache-Control', 'no-store')
  @ApiCookieAuth()
  @ApiCreatedResponse({ standardSchema: roleSchema })
  create(
    @Body({ schema: createRoleSchema }) body: CreateRole,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.roles.create(principal, access, body);
  }
}
