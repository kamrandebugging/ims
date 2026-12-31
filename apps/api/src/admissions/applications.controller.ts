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
  type ApplicationListQuery,
  applicationListQuerySchema,
  applicationListSchema,
  applicationSchema,
  type DocumentUpload,
  documentUploadSchema,
  fileSchema,
  type OfficeApplication,
  officeApplicationSchema,
  uploadLinkSchema,
} from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
} from '../session/decorators.js';
import { FilesService } from '../files/files.service.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { ApplicationsService } from './applications.service.js';

@Controller('applications')
@RequirePermission('student.manage')
@RequireFeature('admissions')
@ApiCookieAuth()
export class ApplicationsController {
  constructor(
    @Inject(ApplicationsService) private readonly applications: ApplicationsService,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: applicationListSchema })
  list(
    @Query({ schema: applicationListQuerySchema }) query: ApplicationListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.applications.list(principal, access, query);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: applicationSchema })
  create(
    @Body({ schema: officeApplicationSchema }) body: OfficeApplication,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.applications.create(principal, access, body);
  }

  /** The same two steps as in the public form, for papers that the office scans. */
  @Post('documents/upload-url')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: uploadLinkSchema })
  requestDocument(
    @Body({ schema: documentUploadSchema }) body: DocumentUpload,
    @CurrentPrincipal() { tenantId }: Principal,
  ) {
    return this.files.requestDocument(tenantId, body);
  }

  @Post('documents/:id/complete')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: fileSchema })
  completeDocument(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() { tenantId }: Principal,
  ) {
    return this.files.completeDocument(tenantId, id);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: applicationSchema })
  get(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.applications.get(principal, access, id);
  }
}
