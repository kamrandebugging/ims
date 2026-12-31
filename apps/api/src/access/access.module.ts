import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';

/** Roles and permissions of an institute. The guard that enforces them is with the sessions. */
@Module({
  controllers: [RolesController],
  // LogContext gives the request number for the audit entry.
  providers: [RolesService, LogContext],
})
export class AccessModule {}
