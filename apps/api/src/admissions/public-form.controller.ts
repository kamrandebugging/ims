import { Body, Controller, Header, Inject, Param, Post } from '@nestjs/common';
import { ApiCreatedResponse } from '@nestjs/swagger';
import {
  applicationReceivedSchema,
  type PublicApplication,
  publicApplicationSchema,
  slugSchema,
} from '@ims/contracts';
import { Public } from '../session/decorators.js';
import { PublicFormService } from './public-form.service.js';

/** No login: the institute comes from its web name, and its private data never comes back. */
@Public()
@Controller('public/:slug')
export class PublicFormController {
  constructor(@Inject(PublicFormService) private readonly forms: PublicFormService) {}

  @Post('applications')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: applicationReceivedSchema })
  submit(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Body({ schema: publicApplicationSchema }) body: PublicApplication,
  ) {
    return this.forms.submit(slug, body);
  }
}
