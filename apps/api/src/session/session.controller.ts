import { Body, Controller, Get, Header, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import {
  loggedOutSchema,
  meSchema,
  reauthenticatedSchema,
  reauthenticateSchema,
  refreshedSchema,
  switchedSchema,
  switchInstituteSchema,
  type Reauthenticate,
  type SwitchInstitute,
} from '@ims/contracts';
import { ACCESS_COOKIE, readCookie, REFRESH_COOKIE } from '../auth/cookies.js';
import { Authenticated, CurrentPrincipal, Public } from './decorators.js';
import type { Principal } from './principal.js';
import { clearedCookies, sessionCookies } from './session-cookies.js';
import { SessionService } from './session.service.js';

interface HttpRequest {
  headers: { cookie?: string };
}
interface HttpResponse {
  setHeader(name: string, value: string[]): void;
}

@Controller('auth')
export class SessionController {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  /** Public: the access token has usually run out when this is called. */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: refreshedSchema })
  async refresh(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse) {
    const token = readCookie(request.headers.cookie, REFRESH_COOKIE);
    response.setHeader('Set-Cookie', sessionCookies(await this.sessions.refresh(token)));
    return { status: 'refreshed' as const };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: loggedOutSchema })
  async logout(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse) {
    const { cookie } = request.headers;
    await this.sessions.end(readCookie(cookie, REFRESH_COOKIE), readCookie(cookie, ACCESS_COOKIE));
    response.setHeader('Set-Cookie', clearedCookies());
    return { status: 'logged_out' as const };
  }

  @Post('institute')
  @Authenticated()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiCookieAuth()
  @ApiOkResponse({ standardSchema: switchedSchema })
  async switchInstitute(
    @Body({ schema: switchInstituteSchema }) body: SwitchInstitute,
    @CurrentPrincipal() principal: Principal,
    @Res({ passthrough: true }) response: HttpResponse,
  ) {
    const tokens = await this.sessions.switchInstitute(principal, body.tenantId);
    response.setHeader('Set-Cookie', sessionCookies(tokens));
    return { status: 'switched' as const };
  }

  @Post('reauthenticate')
  @Authenticated()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiCookieAuth()
  @ApiOkResponse({ standardSchema: reauthenticatedSchema })
  async reauthenticate(
    @Body({ schema: reauthenticateSchema }) body: Reauthenticate,
    @CurrentPrincipal() principal: Principal,
  ) {
    await this.sessions.reauthenticate(principal, body.password);
    return { status: 'reauthenticated' as const };
  }
}

@Controller('me')
export class MeController {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  @Get()
  @Authenticated()
  @Header('Cache-Control', 'no-store')
  @ApiCookieAuth()
  @ApiOkResponse({ standardSchema: meSchema })
  me(@CurrentPrincipal() principal: Principal) {
    return this.sessions.me(principal);
  }
}
