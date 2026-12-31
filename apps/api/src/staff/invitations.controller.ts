import {
  Body,
  Controller,
  Delete,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  acceptInvitationSchema,
  invitationAcceptedSchema,
  invitationCancelledSchema,
  type InviteStaff,
  inviteStaffSchema,
  staffSchema,
} from '@ims/contracts';
import { z } from 'zod';
import {
  CurrentAccess,
  CurrentPrincipal,
  Public,
  RequirePermission,
} from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { InvitationsService } from './invitations.service.js';

@Controller('staff/invitations')
@RequirePermission('staff.manage')
@ApiCookieAuth()
export class InvitationsController {
  constructor(@Inject(InvitationsService) private readonly invitations: InvitationsService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: staffSchema })
  invite(
    @Body({ schema: inviteStaffSchema }) body: InviteStaff,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.invitations.invite(principal, access, body);
  }

  @Post(':id/send-again')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: staffSchema })
  sendAgain(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.invitations.sendAgain(principal, access, id);
  }

  @Delete(':id')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: invitationCancelledSchema })
  async cancel(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    await this.invitations.cancel(principal, access, id);
    return { status: 'cancelled' as const };
  }
}

/** For the person with the link, who may have no account yet. */
@Public()
@Controller('invitations')
export class AcceptInvitationController {
  constructor(@Inject(InvitationsService) private readonly invitations: InvitationsService) {}

  @Post(':token/accept')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: invitationAcceptedSchema })
  accept(
    @Param('token', { schema: z.string().min(1).max(200) }) token: string,
    @Body({ schema: acceptInvitationSchema }) { password }: { password: string },
    @Req() request: { ip?: string },
  ) {
    return this.invitations.accept(token, password, request.ip ?? 'unknown');
  }
}
