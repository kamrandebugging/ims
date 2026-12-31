import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuthModule } from '../auth/auth.module.js';
import { AuditTrail } from './audit-trail.js';
import { BatchesController } from './batches.controller.js';
import { BatchesService } from './batches.service.js';
import { CoursesController } from './courses.controller.js';
import { CoursesService } from './courses.service.js';
import { SubjectsController } from './subjects.controller.js';

/** What is taught, to which group and when. */
@Module({
  imports: [AuthModule],
  controllers: [BatchesController, CoursesController, SubjectsController],
  providers: [BatchesService, CoursesService, AuditTrail, LogContext],
})
export class AcademicsModule {}
