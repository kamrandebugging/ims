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
  Req,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  applicationReceivedSchema,
  type DocumentUpload,
  documentUploadSchema,
  fileSchema,
  type PublicApplication,
  publicApplicationSchema,
  type PublicFormQuery,
  publicFormQuerySchema,
  publicFormSchema,
  slugSchema,
  uploadLinkSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { Public } from '../session/decorators.js';
import { PublicFormService } from './public-form.service.js';

/** No login: the institute comes from its web name, and its private data never comes back. */
@Public()
@Controller('public/:slug')
export class PublicFormController {
  constructor(@Inject(PublicFormService) private readonly forms: PublicFormService) {}

  @Get('application-form')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: publicFormSchema })
  show(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Query({ schema: publicFormQuerySchema }) query: PublicFormQuery,
  ) {
    return this.forms.show(slug, query);
  }

  @Post('documents/upload-url')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: uploadLinkSchema })
  requestDocument(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Body({ schema: documentUploadSchema }) body: DocumentUpload,
    @Req() request: { ip?: string },
  ) {
    return this.forms.requestDocument(slug, body, request.ip ?? 'unknown');
  }

  @Post('documents/:id/complete')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: fileSchema })
  completeDocument(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: z.uuid() }) id: string,
  ) {
    return this.forms.completeDocument(slug, id);
  }

  @Post('applications')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: applicationReceivedSchema })
  submit(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Body({ schema: publicApplicationSchema }) body: PublicApplication,
    @Req() request: { ip?: string },
  ) {
    return this.forms.submit(slug, body, request.ip ?? 'unknown');
  }
}
