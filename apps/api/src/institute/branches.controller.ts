import { Body, Controller, Get, Header, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type BranchListQuery,
  branchListQuerySchema,
  branchListSchema,
  branchSchema,
  type CreateBranch,
  createBranchSchema,
  type UpdateBranch,
  updateBranchSchema,
} from '@ims/contracts';
import { z } from 'zod';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { BranchesService } from './branches.service.js';

@Controller('branches')
@RequirePermission('institute.manage')
@ApiCookieAuth()
export class BranchesController {
  constructor(@Inject(BranchesService) private readonly branches: BranchesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: branchListSchema })
  list(
    @Query({ schema: branchListQuerySchema }) query: BranchListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.branches.list(principal, access, query);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: branchSchema })
  create(
    @Body({ schema: createBranchSchema }) body: CreateBranch,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.branches.create(principal, access, body);
  }

  /** There is no delete: a branch that closes becomes inactive. */
  @Patch(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: branchSchema })
  update(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateBranchSchema }) body: UpdateBranch,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.branches.update(principal, access, id, body);
  }
}
