import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS_COOKIE, readCookie } from '../auth/cookies.js';
import { notLoggedIn, passwordRequired } from '../auth/errors.js';
import { PUBLIC, RECENT_PASSWORD } from './decorators.js';
import type { Principal } from './principal.js';
import { SessionService } from './session.service.js';

/** How long a password that was entered again is remembered. */
export const RECENT_MINUTES = 5;

/** Every endpoint needs a session, unless it says that it is public. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;

    const request = context
      .switchToHttp()
      .getRequest<{ headers: { cookie?: string }; principal?: Principal }>();
    const token = readCookie(request.headers.cookie, ACCESS_COOKIE);
    if (!token) throw notLoggedIn();
    const principal = await this.sessions.authenticate(token);
    request.principal = principal;

    if (this.reflector.getAllAndOverride<boolean>(RECENT_PASSWORD, targets)) {
      const at = principal.reauthenticatedAt?.getTime() ?? 0;
      if (Date.now() - at >= RECENT_MINUTES * 60_000) throw passwordRequired();
    }
    return true;
  }
}
