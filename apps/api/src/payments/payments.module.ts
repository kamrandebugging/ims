import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuditTrail } from '../academics/audit-trail.js';
import { AuthModule } from '../auth/auth.module.js';
import { FilesModule } from '../files/files.module.js';
import { PaymentsController, StudentBalanceController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

/** Money that was received, and its receipts. */
@Module({
  imports: [AuthModule, FilesModule],
  controllers: [PaymentsController, StudentBalanceController],
  providers: [PaymentsService, AuditTrail, LogContext],
})
export class PaymentsModule {}
