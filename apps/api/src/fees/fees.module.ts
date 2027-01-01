import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuditTrail } from '../academics/audit-trail.js';
import { AuthModule } from '../auth/auth.module.js';
import { DiscountsController } from './discounts.controller.js';
import { DiscountsService } from './discounts.service.js';
import { FeePlansController } from './fee-plans.controller.js';
import { FeePlansService } from './fee-plans.service.js';
import { StudentFeesController } from './student-fees.controller.js';
import { StudentFeesService } from './student-fees.service.js';

/** The rules that decide how much each student pays. */
@Module({
  imports: [AuthModule],
  controllers: [DiscountsController, FeePlansController, StudentFeesController],
  providers: [DiscountsService, FeePlansService, StudentFeesService, AuditTrail, LogContext],
})
export class FeesModule {}
