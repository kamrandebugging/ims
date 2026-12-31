import { Body, Controller, Header, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { fileSchema, uploadLinkSchema, type UploadUrl, uploadUrlSchema } from '@ims/contracts';
import { z } from 'zod';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { FilesService } from './files.service.js';

/** Ask for a link, send the file to it, then say it is complete. */
@Controller('files')
@RequirePermission('institute.manage')
@ApiCookieAuth()
export class FilesController {
  constructor(@Inject(FilesService) private readonly files: FilesService) {}

  @Post('upload-url')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: uploadLinkSchema })
  requestUpload(
    @Body({ schema: uploadUrlSchema }) body: UploadUrl,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.files.requestUpload(principal, access, body);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: fileSchema })
  complete(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.files.complete(principal, access, id);
  }
}
