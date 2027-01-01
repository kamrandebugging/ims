import { Controller, Get, Header, Inject, Param, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import { type StudentFeeQuery, studentFeeQuerySchema, studentFeeSchema } from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { StudentFeesService } from './student-fees.service.js';

@Controller('enrollments/:id/fee')
@ApiCookieAuth()
@RequireFeature('fees')
export class StudentFeesController {
  constructor(@Inject(StudentFeesService) private readonly fees: StudentFeesService) {}

  @Get()
  @RequirePermission('fee.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: studentFeeSchema })
  get(
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: studentFeeQuerySchema }) query: StudentFeeQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.fees.get(principal, access, id, query);
  }
}
