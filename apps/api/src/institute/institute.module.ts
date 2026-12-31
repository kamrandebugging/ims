import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuthModule } from '../auth/auth.module.js';
import { FilesModule } from '../files/files.module.js';
import { AcademicSessionsController } from './academic-sessions.controller.js';
import { AcademicSessionsService } from './academic-sessions.service.js';
import { BranchesController } from './branches.controller.js';
import { BranchesService } from './branches.service.js';
import { InstituteController } from './institute.controller.js';
import { InstituteService } from './institute.service.js';
import { SignupController } from './signup.controller.js';
import { SignupService } from './signup.service.js';

/** The institute itself: sign-up, type, branches, settings and features. */
@Module({
  imports: [AuthModule, FilesModule],
  controllers: [
    SignupController,
    BranchesController,
    AcademicSessionsController,
    InstituteController,
  ],
  providers: [
    SignupService,
    BranchesService,
    AcademicSessionsService,
    InstituteService,
    LogContext,
  ],
})
export class InstituteModule {}
