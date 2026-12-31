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
  type Enroll,
  type EnrollmentListQuery,
  enrollmentListQuerySchema,
  enrollmentListSchema,
  enrollmentSchema,
  enrollSchema,
  type LeaveBatch,
  leaveBatchSchema,
  type Transfer,
  transferSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { EnrollmentsService } from './enrollments.service.js';

@Controller()
@ApiCookieAuth()
export class EnrollmentsController {
  constructor(@Inject(EnrollmentsService) private readonly enrollments: EnrollmentsService) {}

  @Get('batches/:id/enrollments')
  @RequirePermission('student.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: enrollmentListSchema })
  list(
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: enrollmentListQuerySchema }) query: EnrollmentListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.enrollments.list(principal, access, id, query);
  }

  @Post('batches/:id/enrollments')
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: enrollmentSchema })
  enroll(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: enrollSchema }) body: Enroll,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.enrollments.enroll(principal, access, id, body);
  }

  @Post('enrollments/:id/transfer')
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: enrollmentSchema })
  transfer(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: transferSchema }) body: Transfer,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.enrollments.transfer(principal, access, id, body);
  }

  @Post('enrollments/:id/leave')
  @RequirePermission('student.manage')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: enrollmentSchema })
  leave(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: leaveBatchSchema }) body: LeaveBatch,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.enrollments.leave(principal, access, id, body);
  }
}
