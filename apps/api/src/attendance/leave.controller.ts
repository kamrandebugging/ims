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
  type ApproveLeave,
  approveLeaveSchema,
  type LeaveListQuery,
  leaveListQuerySchema,
  leaveListSchema,
  leaveSchema,
  type RejectLeave,
  rejectLeaveSchema,
  type RequestLeave,
  requestLeaveSchema,
} from '@ims/contracts';
import { z } from 'zod';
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

  @Post(':id/approve')
  @RequirePermission('attendance.mark')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: leaveSchema })
  approve(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: approveLeaveSchema }) body: ApproveLeave,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.leave.approve(principal, access, id, body);
  }

  @Post(':id/reject')
  @RequirePermission('attendance.mark')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: leaveSchema })
  reject(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: rejectLeaveSchema }) body: RejectLeave,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.leave.reject(principal, access, id, body);
  }
}
