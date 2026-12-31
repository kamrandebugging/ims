import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Feature, findScope, type Permission } from '@ims/contracts';
import { findAccess, PrismaClient } from '@ims/db';
import { featureDisabled, notPermitted } from '../access/errors.js';
import { ACCESS_COOKIE, readCookie } from '../auth/cookies.js';
import { notLoggedIn, passwordRequired } from '../auth/errors.js';
import { AUTHENTICATED, FEATURE, PERMISSION, PUBLIC, RECENT_PASSWORD } from './decorators.js';
import type { Principal, RequestAccess } from './principal.js';
import { SessionService } from './session.service.js';

/** How long a password that was entered again is remembered. */
export const RECENT_MINUTES = 5;

/**
 * Runs before any business code: the session, then the membership, then the right and the
 * feature of the endpoint. An endpoint that declares no access is closed.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PrismaClient) private readonly db: PrismaClient,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const feature = this.reflector.getAllAndOverride<Feature>(FEATURE, targets);
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) {
      // Without a login there is no institute to ask, so the service must check it itself.
      if (feature) throw notPermitted();
      return true;
    }

    const request = context.switchToHttp().getRequest<{
      headers: { cookie?: string };
      principal?: Principal;
      access?: RequestAccess;
    }>();
    const token = readCookie(request.headers.cookie, ACCESS_COOKIE);
    if (!token) throw notLoggedIn();
    const principal = await this.sessions.authenticate(token);
    request.principal = principal;

    const permission = this.reflector.getAllAndOverride<Permission>(PERMISSION, targets);
    const access =
      (permission || feature) && (await findAccess(this.db, principal.userId, principal.tenantId));
    if (permission) {
      const scope = access && findScope(access.permissions, permission);
      if (!access || !scope) throw notPermitted();
      request.access = { ...access, scope };
    } else if (!this.reflector.getAllAndOverride<boolean>(AUTHENTICATED, targets)) {
      throw notPermitted();
    }
    if (feature && !(access && access.institute.features.includes(feature))) {
      throw featureDisabled();
    }

    if (this.reflector.getAllAndOverride<boolean>(RECENT_PASSWORD, targets)) {
      const at = principal.reauthenticatedAt?.getTime() ?? 0;
      if (Date.now() - at >= RECENT_MINUTES * 60_000) throw passwordRequired();
    }
    return true;
  }
}
