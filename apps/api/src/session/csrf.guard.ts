import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { crossSite } from '../auth/errors.js';
import { ENV, type Env } from '../env.js';
import { SIGNED_WEBHOOK } from './decorators.js';

/** Our web app sends this. A form on another website cannot add a header. */
export const CLIENT_HEADER = 'x-ims-client';
const READS_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Refuses requests that another website sends in a person's name. */
@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly ownOrigin: string;

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ENV) env: Env,
  ) {
    this.ownOrigin = new URL(env.WEB_URL).origin;
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<{ method: string; headers: Record<string, string | undefined> }>();
    if (READS_ONLY.has(request.method)) return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(SIGNED_WEBHOOK, targets)) return true;

    const { headers } = request;
    const site = headers['sec-fetch-site'];
    if (site === 'cross-site') throw crossSite();
    // Older browsers do not say where a request comes from, but they send the address.
    const origin = headers['origin'];
    if (!site && origin !== undefined && origin !== this.ownOrigin) throw crossSite();
    if (!headers[CLIENT_HEADER]) throw crossSite();
    return true;
  }
}
