import { Body, Controller, Get, Header, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  courseListSchema,
  courseSchema,
  type CreateCourse,
  createCourseSchema,
  type TeachingListQuery,
  teachingListQuerySchema,
  type UpdateCourse,
  updateCourseSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { CoursesService } from './courses.service.js';

@Controller('courses')
@ApiCookieAuth()
export class CoursesController {
  constructor(@Inject(CoursesService) private readonly courses: CoursesService) {}

  @Get()
  @RequirePermission('schedule.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: courseListSchema })
  list(
    @Query({ schema: teachingListQuerySchema }) query: TeachingListQuery,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.courses.list(principal, query);
  }

  @Post()
  @RequirePermission('schedule.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: courseSchema })
  create(
    @Body({ schema: createCourseSchema }) body: CreateCourse,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.courses.create(principal, access, body);
  }

  @Patch(':id')
  @RequirePermission('schedule.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: courseSchema })
  update(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateCourseSchema }) body: UpdateCourse,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.courses.update(principal, access, id, body);
  }
}
