import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuthModule } from '../auth/auth.module.js';
import { SignupController } from './signup.controller.js';
import { SignupService } from './signup.service.js';

/** The institute itself: sign-up, type, settings and features. */
@Module({
  imports: [AuthModule],
  controllers: [SignupController],
  providers: [SignupService, LogContext],
})
export class InstituteModule {}
