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
import { ApiCookieAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse } from '@nestjs/swagger';
import {
  type ApproveRefund,
  approveRefundSchema,
  type CreateRefund,
  createRefundSchema,
  ledgerSchema,
  type MoneyCheckListQuery,
  moneyCheckListQuerySchema,
  moneyCheckListSchema,
  type RefundListQuery,
  refundListQuerySchema,
  refundListSchema,
  refundSchema,
  type RejectRefund,
  rejectRefundSchema,
} from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
  RequiresRecentPassword,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { IdempotencyKey } from './once.js';
import { RefundsService } from './refunds.service.js';

@Controller('payments/:id')
@ApiCookieAuth()
@RequireFeature('fees')
@RequirePermission('refund.request')
export class PaymentRefundsController {
  constructor(@Inject(RefundsService) private readonly refunds: RefundsService) {}

  /** Waits for the owner. Also for a receipt that was written by mistake. */
  @Post('refunds')
  @Header('Cache-Control', 'no-store')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ standardSchema: refundSchema })
  request(
    @IdempotencyKey() key: string,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: createRefundSchema }) body: CreateRefund,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.refunds.request(principal, access, id, key, body);
  }

  @Get('ledger')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: ledgerSchema })
  ledger(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.refunds.ledger(principal, access, id);
  }
}

@Controller('refunds')
@ApiCookieAuth()
@RequireFeature('fees')
export class RefundsController {
  constructor(@Inject(RefundsService) private readonly refunds: RefundsService) {}

  @Get()
  @RequirePermission('refund.request')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: refundListSchema })
  list(
    @Query({ schema: refundListQuerySchema }) query: RefundListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.refunds.list(principal, access, query);
  }

  /** Only the owner, and only after the password was entered again. */
  @Post(':id/approve')
  @RequirePermission('refund.approve')
  @RequiresRecentPassword()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: refundSchema })
  approve(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: approveRefundSchema }) { note }: ApproveRefund,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.refunds.decide(principal, access, id, 'approved', note ?? null);
  }

  @Post(':id/reject')
  @RequirePermission('refund.approve')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: refundSchema })
  reject(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: rejectRefundSchema }) { note }: RejectRefund,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.refunds.decide(principal, access, id, 'rejected', note);
  }
}

@Controller('money-checks')
@ApiCookieAuth()
@RequireFeature('fees')
export class MoneyChecksController {
  constructor(@Inject(RefundsService) private readonly refunds: RefundsService) {}

  /** The result of each day for each branch, with everything that does not match. */
  @Get()
  @RequirePermission('refund.request')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: moneyCheckListSchema })
  list(
    @Query({ schema: moneyCheckListQuerySchema }) query: MoneyCheckListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.refunds.checks(principal, access, query);
  }
}
