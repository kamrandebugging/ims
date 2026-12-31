import { Body, Controller, Get, Header, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type CreateStudent,
  createStudentSchema,
  type StudentListQuery,
  studentListQuerySchema,
  studentListSchema,
  studentSchema,
  type UpdateStudent,
  updateStudentSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { StudentsService } from './students.service.js';

@Controller('students')
@ApiCookieAuth()
export class StudentsController {
  constructor(@Inject(StudentsService) private readonly students: StudentsService) {}

  @Get()
  @RequirePermission('student.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: studentListSchema })
  list(
    @Query({ schema: studentListQuerySchema }) query: StudentListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.students.list(principal, access, query);
  }

  @Post()
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: studentSchema })
  create(
    @Body({ schema: createStudentSchema }) body: CreateStudent,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.students.create(principal, access, body);
  }

  @Get(':id')
  @RequirePermission('student.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: studentSchema })
  get(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.students.get(principal, access, id);
  }

  @Patch(':id')
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: studentSchema })
  update(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateStudentSchema }) body: UpdateStudent,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.students.update(principal, access, id, body);
  }
}
