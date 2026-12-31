import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuthModule } from '../auth/auth.module.js';
import { AcceptInvitationController, InvitationsController } from './invitations.controller.js';
import { InvitationsService } from './invitations.service.js';

/** The people who work in an institute: invitations, roles, branches and removal. */
@Module({
  imports: [AuthModule],
  controllers: [InvitationsController, AcceptInvitationController],
  providers: [InvitationsService, LogContext],
})
export class StaffModule {}
