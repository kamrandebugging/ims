import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuditTrail } from '../academics/audit-trail.js';
import { AuthModule } from '../auth/auth.module.js';
import { AbsenceAlerts } from './absence-alerts.js';
import { AttendanceController } from './attendance.controller.js';
import { AttendanceService } from './attendance.service.js';
import { LeaveController } from './leave.controller.js';
import { LeaveService } from './leave.service.js';

/** Who was in class, and who had leave. */
@Module({
  imports: [AuthModule],
  controllers: [AttendanceController, LeaveController],
  providers: [AttendanceService, LeaveService, AbsenceAlerts, AuditTrail, LogContext],
})
export class AttendanceModule {}
