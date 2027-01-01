import { Module } from '@nestjs/common';
import { createProviders, LogContext, MerchantKeys, PaymentProviders } from '@ims/server';
import { AuditTrail } from '../academics/audit-trail.js';
import { AuthModule } from '../auth/auth.module.js';
import { ENV, type Env } from '../env.js';
import { FilesModule } from '../files/files.module.js';
import { CallbacksController } from './callbacks.controller.js';
import { CallbackGuard, CallbacksService } from './callbacks.service.js';
import { MerchantAccountsController } from './merchant-accounts.controller.js';
import { MerchantAccountsService } from './merchant-accounts.service.js';
import { OnlinePaymentsService } from './online-payments.service.js';
import { PaymentLinksController } from './payment-links.controller.js';
import { PaymentLinksService } from './payment-links.service.js';
import { PaymentsController, StudentBalanceController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import {
  MoneyChecksController,
  PaymentRefundsController,
  RefundsController,
} from './refunds.controller.js';
import { RefundsService } from './refunds.service.js';

/** Money that was received, and its receipts. */
@Module({
  imports: [AuthModule, FilesModule],
  controllers: [
    PaymentsController,
    StudentBalanceController,
    PaymentRefundsController,
    RefundsController,
    MoneyChecksController,
    MerchantAccountsController,
    PaymentLinksController,
    CallbacksController,
  ],
  providers: [
    PaymentsService,
    RefundsService,
    MerchantAccountsService,
    PaymentLinksService,
    OnlinePaymentsService,
    CallbacksService,
    CallbackGuard,
    AuditTrail,
    LogContext,
    {
      provide: MerchantKeys,
      inject: [ENV],
      useFactory: (env: Env) => new MerchantKeys(env.PAYMENT_SECRET),
    },
    { provide: PaymentProviders, inject: [ENV], useFactory: (env: Env) => createProviders(env) },
  ],
})
export class PaymentsModule {}
