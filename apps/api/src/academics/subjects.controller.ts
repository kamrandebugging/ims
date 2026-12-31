import { Body, Controller, Get, Header, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type CreateSubject,
  createSubjectSchema,
  subjectListSchema,
  subjectSchema,
  type TeachingListQuery,
  teachingListQuerySchema,
  type UpdateSubject,
  updateSubjectSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { CoursesService } from './courses.service.js';

@Controller('subjects')
@ApiCookieAuth()
export class SubjectsController {
  constructor(@Inject(CoursesService) private readonly courses: CoursesService) {}

  @Get()
  @RequirePermission('schedule.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: subjectListSchema })
  listSubjects(
    @Query({ schema: teachingListQuerySchema }) query: TeachingListQuery,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.courses.listSubjects(principal, query);
  }

  @Post()
  @RequirePermission('schedule.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: subjectSchema })
  createSubject(
    @Body({ schema: createSubjectSchema }) body: CreateSubject,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.courses.createSubject(principal, access, body);
  }

  @Patch(':id')
  @RequirePermission('schedule.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: subjectSchema })
  updateSubject(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateSubjectSchema }) body: UpdateSubject,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.courses.updateSubject(principal, access, id, body);
  }
}
