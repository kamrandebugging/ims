import { Body, Controller, Get, Header, Inject, Param, Patch, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import {
  type ClassListQuery,
  classListQuerySchema,
  classListSchema,
  classSessionSchema,
  type UpdateClass,
  updateClassSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { ClassesService } from './classes.service.js';

@Controller('sessions')
@ApiCookieAuth()
export class ClassesController {
  constructor(@Inject(ClassesService) private readonly classes: ClassesService) {}

  @Get()
  @RequirePermission('schedule.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: classListSchema })
  list(
    @Query({ schema: classListQuerySchema }) query: ClassListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.classes.list(principal, access, query);
  }

  @Patch(':id')
  @RequirePermission('schedule.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: classSessionSchema })
  update(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateClassSchema }) body: UpdateClass,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.classes.update(principal, access, id, body);
  }
}
