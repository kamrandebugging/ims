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
  type CashPayment,
  cashPaymentSchema,
  cashPreviewSchema,
  type PaymentListQuery,
  paymentListQuerySchema,
  paymentListSchema,
  paymentSchema,
  receiptLinkSchema,
  studentBalanceSchema,
} from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireFeature,
  RequirePermission,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { IdempotencyKey } from './once.js';
import { PaymentsService } from './payments.service.js';

/** No address here changes or deletes a payment. A mistake gets a reversal beside it. */
@Controller('payments')
@ApiCookieAuth()
@RequireFeature('fees')
export class PaymentsController {
  constructor(@Inject(PaymentsService) private readonly payments: PaymentsService) {}

  @Get()
  @RequirePermission('fee.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: paymentListSchema })
  list(
    @Query({ schema: paymentListQuerySchema }) query: PaymentListQuery,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.payments.list(principal, access, query);
  }

  /** Which invoices the money would pay. Show this before the payment is saved. */
  @Post('cash/preview')
  @RequirePermission('cash.create')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: cashPreviewSchema })
  preview(
    @Body({ schema: cashPaymentSchema }) body: CashPayment,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.payments.preview(principal, access, body);
  }

  /** The same key again gives the same receipt, and no second payment. */
  @Post('cash')
  @RequirePermission('cash.create')
  @Header('Cache-Control', 'no-store')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ standardSchema: paymentSchema })
  takeCash(
    @IdempotencyKey() key: string,
    @Body({ schema: cashPaymentSchema }) body: CashPayment,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.payments.takeCash(principal, access, key, body);
  }

  @Get(':id')
  @RequirePermission('fee.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: paymentSchema })
  get(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.payments.get(principal, access, id);
  }

  @Get(':id/receipt')
  @RequirePermission('fee.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: receiptLinkSchema })
  receipt(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.payments.receipt(principal, access, id);
  }
}

@Controller('students/:id/balance')
@ApiCookieAuth()
@RequireFeature('fees')
export class StudentBalanceController {
  constructor(@Inject(PaymentsService) private readonly payments: PaymentsService) {}

  @Get()
  @RequirePermission('fee.view')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: studentBalanceSchema })
  balance(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.payments.balance(principal, access, id);
  }
}
