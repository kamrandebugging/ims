import { Body, Controller, Get, Header, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type AcademicSessionListQuery,
  academicSessionListQuerySchema,
  academicSessionListSchema,
  academicSessionSchema,
  type CreateAcademicSession,
  createAcademicSessionSchema,
  type UpdateAcademicSession,
  updateAcademicSessionSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { AcademicSessionsService } from './academic-sessions.service.js';

@Controller('academic-sessions')
@RequirePermission('institute.manage')
@ApiCookieAuth()
export class AcademicSessionsController {
  constructor(
    @Inject(AcademicSessionsService) private readonly sessions: AcademicSessionsService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: academicSessionListSchema })
  list(
    @Query({ schema: academicSessionListQuerySchema }) query: AcademicSessionListQuery,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.sessions.list(principal, query);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: academicSessionSchema })
  create(
    @Body({ schema: createAcademicSessionSchema }) body: CreateAcademicSession,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.sessions.create(principal, access, body);
  }

  /** There is no delete: batches, fees and results stay with their session. */
  @Patch(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: academicSessionSchema })
  update(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateAcademicSessionSchema }) body: UpdateAcademicSession,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.sessions.update(principal, access, id, body);
  }
}
