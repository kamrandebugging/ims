import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuditTrail } from '../academics/audit-trail.js';
import { AuthModule } from '../auth/auth.module.js';
import { AbsenceAlerts } from './absence-alerts.js';
import { AttendanceController } from './attendance.controller.js';
import { AttendanceService } from './attendance.service.js';

/** Who was in class, and who had leave. */
@Module({
  imports: [AuthModule],
  controllers: [AttendanceController],
  providers: [AttendanceService, AbsenceAlerts, AuditTrail, LogContext],
})
export class AttendanceModule {}
