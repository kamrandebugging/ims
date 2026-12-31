import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import {
  EXCEL_TYPE,
  importCheckSchema,
  type ImportRequest,
  importRequestSchema,
  type ImportUpload,
  importUploadSchema,
  jobStartedSchema,
  uploadLinkSchema,
} from '@ims/contracts';
import { FilesService } from '../../files/files.service.js';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../../session/decorators.js';
import type { Principal, RequestAccess } from '../../session/principal.js';
import { ImportService } from './import.service.js';
import { template } from './workbook.js';

@Controller('students/import')
@ApiCookieAuth()
export class ImportController {
  constructor(
    @Inject(ImportService) private readonly imports: ImportService,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  @Get('template')
  @RequirePermission('student.manage')
  @ApiOkResponse({ content: { [EXCEL_TYPE]: { schema: { type: 'string', format: 'binary' } } } })
  async template() {
    const disposition = 'attachment; filename="students.xlsx"';
    return new StreamableFile(await template(), { type: EXCEL_TYPE, disposition });
  }

  @Post('upload-url')
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: uploadLinkSchema })
  requestUpload(
    @Body({ schema: importUploadSchema }) body: ImportUpload,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.files.requestImport(principal, body);
  }

  @Post('check')
  @RequirePermission('student.manage')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: importCheckSchema })
  check(
    @Body({ schema: importRequestSchema }) body: ImportRequest,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.imports.check(principal, access, body);
  }

  /** Follow the import with GET /jobs/:id. */
  @Post()
  @RequirePermission('student.manage')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @ApiAcceptedResponse({ standardSchema: jobStartedSchema })
  start(
    @Body({ schema: importRequestSchema }) body: ImportRequest,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.imports.start(principal, access, body);
  }
}
