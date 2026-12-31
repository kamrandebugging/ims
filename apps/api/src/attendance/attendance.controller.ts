import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import {
  attendanceDetailSchema,
  attendanceSheetSchema,
  type CorrectAttendance,
  correctAttendanceSchema,
  type SaveAttendance,
  saveAttendanceSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { AttendanceService } from './attendance.service.js';

@Controller()
@ApiCookieAuth()
export class AttendanceController {
  constructor(@Inject(AttendanceService) private readonly attendance: AttendanceService) {}

  @Get('sessions/:id/attendance')
  @RequirePermission('attendance.mark')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: attendanceSheetSchema })
  sheet(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.attendance.sheet(principal, access, id);
  }

  @Put('sessions/:id/attendance')
  @RequirePermission('attendance.mark')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: attendanceSheetSchema })
  save(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: saveAttendanceSchema }) body: SaveAttendance,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.attendance.save(principal, access, id, body);
  }

  @Get('attendance/:id')
  @RequirePermission('attendance.mark')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: attendanceDetailSchema })
  detail(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.attendance.detail(principal, access, id);
  }

  @Patch('attendance/:id')
  @RequirePermission('attendance.mark')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: attendanceDetailSchema })
  correct(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: correctAttendanceSchema }) body: CorrectAttendance,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.attendance.correct(principal, access, id, body);
  }

  @Post('attendance/:id/correction-message')
  @RequirePermission('attendance.mark')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: attendanceDetailSchema })
  sendCorrection(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.attendance.sendCorrection(principal, access, id);
  }
}
