import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuthModule } from '../auth/auth.module.js';
import { BranchesController } from './branches.controller.js';
import { BranchesService } from './branches.service.js';
import { SignupController } from './signup.controller.js';
import { SignupService } from './signup.service.js';

/** The institute itself: sign-up, type, branches, settings and features. */
@Module({
  imports: [AuthModule],
  controllers: [SignupController, BranchesController],
  providers: [SignupService, BranchesService, LogContext],
})
export class InstituteModule {}
