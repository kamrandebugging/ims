import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type AddDocument,
  addDocumentSchema,
  type AddGuardian,
  addGuardianSchema,
  type CreateStudent,
  createStudentSchema,
  type DocumentUpload,
  documentUploadSchema,
  fileSchema,
  type StudentListQuery,
  studentListQuerySchema,
  studentListSchema,
  studentSchema,
  type UpdateGuardian,
  updateGuardianSchema,
  type UpdateStudent,
  updateStudentSchema,
  uploadLinkSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { FilesService } from '../files/files.service.js';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { StudentsService } from './students.service.js';

@Controller('students')
@ApiCookieAuth()
export class StudentsController {
  constructor(
    @Inject(StudentsService) private readonly students: StudentsService,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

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

  @Post('documents/upload-url')
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: uploadLinkSchema })
  requestDocument(
    @Body({ schema: documentUploadSchema }) body: DocumentUpload,
    @CurrentPrincipal() { tenantId }: Principal,
  ) {
    return this.files.requestDocument(tenantId, body);
  }

  @Post('documents/:id/complete')
  @RequirePermission('student.manage')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: fileSchema })
  completeDocument(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() { tenantId }: Principal,
  ) {
    return this.files.completeDocument(tenantId, id);
  }

  @Post(':id/documents')
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: studentSchema })
  addDocument(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: addDocumentSchema }) body: AddDocument,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.students.addDocument(principal, access, id, body);
  }

  @Post(':id/guardians')
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: studentSchema })
  addGuardian(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: addGuardianSchema }) body: AddGuardian,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.students.addGuardian(principal, access, id, body);
  }

  @Patch(':id/guardians/:guardianId')
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: studentSchema })
  updateGuardian(
    @Param('id', { schema: z.uuid() }) id: string,
    @Param('guardianId', { schema: z.uuid() }) guardianId: string,
    @Body({ schema: updateGuardianSchema }) body: UpdateGuardian,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.students.updateGuardian(principal, access, id, guardianId, body);
  }

  @Delete(':id/guardians/:guardianId')
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: studentSchema })
  removeGuardian(
    @Param('id', { schema: z.uuid() }) id: string,
    @Param('guardianId', { schema: z.uuid() }) guardianId: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.students.removeGuardian(principal, access, id, guardianId);
  }
}
