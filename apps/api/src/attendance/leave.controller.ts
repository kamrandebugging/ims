import { Body, Controller, Get, Header, Inject, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type LeaveListQuery,
  leaveListQuerySchema,
  leaveListSchema,
  leaveSchema,
  type RequestLeave,
  requestLeaveSchema,
} from '@ims/contracts';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { LeaveService } from './leave.service.js';

@Controller('leave-requests')
@ApiCookieAuth()
export class LeaveController {
  constructor(@Inject(LeaveService) private readonly leave: LeaveService) {}

  @Get()
  @RequirePermission('student.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: leaveListSchema })
  list(
    @Query({ schema: leaveListQuerySchema }) query: LeaveListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.leave.list(principal, access, query);
  }

  @Post()
  @RequirePermission('student.view')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: leaveSchema })
  request(
    @Body({ schema: requestLeaveSchema }) body: RequestLeave,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.leave.request(principal, access, body);
  }
}
