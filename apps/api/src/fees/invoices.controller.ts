import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiAcceptedResponse, ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import {
  type GenerateInvoices,
  generateInvoicesSchema,
  invoiceDetailSchema,
  invoiceJobSchema,
  type InvoiceListQuery,
  invoiceListQuerySchema,
  invoiceListSchema,
  jobStartedSchema,
  type SetFine,
  setFineSchema,
} from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { InvoicesService } from './invoices.service.js';

@Controller('invoices')
@ApiCookieAuth()
@RequireFeature('fees')
export class InvoicesController {
  constructor(@Inject(InvoicesService) private readonly invoices: InvoicesService) {}

  @Get()
  @RequirePermission('fee.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: invoiceListSchema })
  list(
    @Query({ schema: invoiceListQuerySchema }) query: InvoiceListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.invoices.list(principal, access, query);
  }

  /** Runs in the background. Follow it with GET /invoices/jobs/:id. */
  @Post('generate')
  @RequirePermission('institute.manage')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @ApiAcceptedResponse({ standardSchema: jobStartedSchema })
  generate(
    @Body({ schema: generateInvoicesSchema }) { branchId }: GenerateInvoices,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.invoices.generate(principal, access, branchId);
  }

  @Get('jobs/:id')
  @RequirePermission('institute.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: invoiceJobSchema })
  job(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.invoices.job(principal, access, id);
  }

  @Get(':id')
  @RequirePermission('fee.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: invoiceDetailSchema })
  get(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.invoices.get(principal, access, id);
  }

  /** Only the owner. The system never adds a fine, however late the payment is. */
  @Put(':id/fine')
  @RequirePermission('fine.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: invoiceDetailSchema })
  setFine(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: setFineSchema }) { amountPaisa }: SetFine,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.invoices.setFine(principal, access, id, amountPaisa);
  }
}
