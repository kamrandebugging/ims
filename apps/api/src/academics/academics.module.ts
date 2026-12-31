import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuthModule } from '../auth/auth.module.js';
import { AuditTrail } from './audit-trail.js';
import { BatchesController } from './batches.controller.js';
import { BatchesService } from './batches.service.js';
import { ClassesController } from './classes.controller.js';
import { ClassesService } from './classes.service.js';
import { CoursesController } from './courses.controller.js';
import { CoursesService } from './courses.service.js';
import { EnrollmentsController } from './enrollments.controller.js';
import { EnrollmentsService } from './enrollments.service.js';
import { SubjectsController } from './subjects.controller.js';

/** What is taught, to which group and when. */
@Module({
  imports: [AuthModule],
  controllers: [
    BatchesController,
    ClassesController,
    CoursesController,
    EnrollmentsController,
    SubjectsController,
  ],
  providers: [
    BatchesService,
    ClassesService,
    CoursesService,
    EnrollmentsService,
    AuditTrail,
    LogContext,
  ],
})
export class AcademicsModule {}
