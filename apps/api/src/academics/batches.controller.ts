import { Body, Controller, Get, Header, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type BatchListQuery,
  batchListQuerySchema,
  batchListSchema,
  batchSchema,
  type CreateBatch,
  createBatchSchema,
  type UpdateBatch,
  updateBatchSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { BatchesService } from './batches.service.js';

@Controller('batches')
@ApiCookieAuth()
export class BatchesController {
  constructor(@Inject(BatchesService) private readonly batches: BatchesService) {}

  @Get()
  @RequirePermission('schedule.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: batchListSchema })
  list(
    @Query({ schema: batchListQuerySchema }) query: BatchListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.batches.list(principal, access, query);
  }

  @Post()
  @RequirePermission('schedule.manage')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: batchSchema })
  create(
    @Body({ schema: createBatchSchema }) body: CreateBatch,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.batches.create(principal, access, body);
  }

  @Get(':id')
  @RequirePermission('schedule.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: batchSchema })
  get(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.batches.get(principal, access, id);
  }

  @Patch(':id')
  @RequirePermission('schedule.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: batchSchema })
  update(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateBatchSchema }) body: UpdateBatch,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.batches.update(principal, access, id, body);
  }
}
