import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { type Me, TERMS } from '@ims/contracts';
import { findAccess, PrismaClient, withInstitute } from '@ims/db';
import { randomToken, sha256 } from '@ims/server';
import { z } from 'zod';
import {
  invalidLogin,
  notFound,
  notLoggedIn,
  refreshInProgress,
  sessionEnded,
  wrongPassword,
} from '../auth/errors.js';
import { checkPassword } from '../auth/password.js';
import { LIMITS, RateLimiter } from '../auth/rate-limiter.js';
import { familyMemberships, staffMemberships } from '../auth/staff.js';
import { FilesService } from '../files/files.service.js';
import { limitsOf } from './limits.js';
import type { LoginMethod, Principal } from './principal.js';

export const ACCESS_SECONDS = 10 * 60;
/** Two honest refreshes can meet, for example from two tabs. Later, reuse means theft. */
export const REUSE_GRACE_SECONDS = 10;

export interface Tokens {
  access: string;
  refresh?: { token: string; seconds: number };
}

/** The access token holds three numbers and nothing about the person. */
const claimsSchema = z.object({ sub: z.uuid(), sid: z.uuid(), tid: z.uuid() });

@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  /** Signs in: called only after every step of a login has passed. */
  async start(userId: string, method: LoginMethod): Promise<Tokens> {
    const institutes = await this.institutesOf(userId, method);
    const [first] = institutes;
    if (!first) throw invalidLogin();

    const session = await this.db.authSession.create({
      data: { userId, method, currentTenantId: first.tenantId, lastUsedAt: new Date() },
    });
    const { idleSeconds } = limitsOf(institutes.map(({ role }) => role));
    return this.issue(session.id, userId, first.tenantId, idleSeconds);
  }

  /** Checks an access token against the session and the membership as they are now. */
  async authenticate(accessToken: string): Promise<Principal> {
    const claims = await this.jwt
      .verifyAsync<object>(accessToken, { algorithms: ['HS256'] })
      .then((payload) => claimsSchema.parse(payload))
      .catch(() => {
        throw notLoggedIn();
      });
    const { session, institutes, current } = await this.live(claims.sid);
    // After a switch of institute, the token of the old one is no longer accepted.
    if (session.userId !== claims.sub || current.tenantId !== claims.tid) throw notLoggedIn();
    return {
      userId: session.userId,
      sessionId: session.id,
      tenantId: current.tenantId,
      role: current.role,
      institutes,
      method: session.method as LoginMethod,
      reauthenticatedAt: session.reauthenticatedAt,
    };
  }

  /** Gives a new pair of tokens. A refresh token works once. */
  async refresh(token: string | undefined): Promise<Tokens> {
    const found = token
      ? await this.db.refreshToken.findUnique({ where: { tokenHash: sha256(token) } })
      : null;
    if (!found) throw sessionEnded();

    if (found.usedAt) {
      if (Date.now() - found.usedAt.getTime() <= REUSE_GRACE_SECONDS * 1000) {
        throw refreshInProgress();
      }
      // Somebody kept an old token. The thief and the owner cannot be told apart.
      await this.revoke(found.sessionId);
      this.logger.warn({ event: 'refresh_token_reused', sessionId: found.sessionId });
      throw sessionEnded();
    }

    const { session, current, idleSeconds } = await this.live(found.sessionId);
    const claimed = await this.db.refreshToken.updateMany({
      where: { id: found.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw refreshInProgress();

    await this.db.authSession.updateMany({
      where: { id: session.id },
      data: { lastUsedAt: new Date() },
    });
    return this.issue(session.id, session.userId, current.tenantId, idleSeconds);
  }

  /** Ends the session of whichever token the browser still has. */
  async end(refreshToken: string | undefined, accessToken: string | undefined): Promise<void> {
    const found = refreshToken
      ? await this.db.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } })
      : null;
    if (found) await this.revoke(found.sessionId);
    else if (accessToken) {
      const principal = await this.authenticate(accessToken).catch(() => null);
      if (principal) await this.revoke(principal.sessionId);
    }
  }

  /** Ends every session of a person, for example after a password change. */
  async endAll(userId: string): Promise<void> {
    await this.db.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async switchInstitute(principal: Principal, tenantId: string): Promise<Tokens> {
    if (!principal.institutes.some((m) => m.tenantId === tenantId)) throw notFound();
    await this.db.authSession.updateMany({
      where: { id: principal.sessionId },
      data: { currentTenantId: tenantId },
    });
    return { access: await this.accessToken(principal.userId, tenantId, principal.sessionId) };
  }

  /** Before refunds, key changes and role changes. */
  async reauthenticate(principal: Principal, password: string): Promise<void> {
    await this.limiter.attempt(LIMITS.reauthenticate, principal.userId);
    const user = await this.db.user.findUnique({ where: { id: principal.userId } });
    const correct =
      principal.method === 'password' && (await checkPassword(user?.passwordHash, password));
    if (!correct) throw wrongPassword();

    await this.limiter.clear(LIMITS.reauthenticate, principal.userId);
    await this.db.authSession.updateMany({
      where: { id: principal.sessionId },
      data: { reauthenticatedAt: new Date() },
    });
  }

  async me(principal: Principal): Promise<Me> {
    const user = await this.db.user.findUnique({ where: { id: principal.userId } });
    if (!user) throw notLoggedIn();
    const institutes = principal.institutes.map(({ tenantId, tenantName, role }) => ({
      id: tenantId,
      name: tenantName,
      role,
    }));
    const access = await findAccess(this.db, principal.userId, principal.tenantId);
    if (!access) throw notLoggedIn();
    const logoUrl = await withInstitute(this.db, principal.tenantId, (tx) =>
      this.files.logoUrl(tx, principal.tenantId),
    );
    return {
      logoUrl,
      permissions: access.permissions,
      allBranches: access.allBranches,
      branchIds: access.branchIds,
      instituteType: access.institute.type,
      features: access.institute.features,
      terms: TERMS[access.institute.type],
      user: { id: user.id, name: user.name },
      institute: institutes.find(({ id }) => id === principal.tenantId)!,
      institutes,
    };
  }

  /** The session, when it has not ended, run out or lost its institute. */
  private async live(sessionId: string) {
    const session = await this.db.authSession.findUnique({ where: { id: sessionId } });
    if (!session || session.revokedAt) throw sessionEnded();

    const institutes = await this.institutesOf(session.userId, session.method as LoginMethod);
    const current = institutes.find((m) => m.tenantId === session.currentTenantId);
    const limits = limitsOf(institutes.map(({ role }) => role));
    const now = Date.now();
    const over =
      // Removed from the institute: it ends now and does not come back.
      !current ||
      now - session.createdAt.getTime() >= limits.maxSeconds * 1000 ||
      now - session.lastUsedAt.getTime() >= limits.idleSeconds * 1000;
    if (over) {
      await this.revoke(session.id);
      throw sessionEnded();
    }
    return { session, institutes, current, idleSeconds: limits.idleSeconds };
  }

  private institutesOf(userId: string, method: LoginMethod) {
    const find = method === 'code' ? familyMemberships : staffMemberships;
    return find(this.db, userId);
  }

  private async issue(
    sessionId: string,
    userId: string,
    tenantId: string,
    idleSeconds: number,
  ): Promise<Tokens> {
    // 256 random bits. Only the hash is stored.
    const token = randomToken();
    await this.db.refreshToken.create({ data: { sessionId, tokenHash: sha256(token) } });
    return {
      access: await this.accessToken(userId, tenantId, sessionId),
      refresh: { token, seconds: idleSeconds },
    };
  }

  private accessToken(userId: string, tenantId: string, sessionId: string): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, tid: tenantId, sid: sessionId },
      { algorithm: 'HS256', expiresIn: ACCESS_SECONDS },
    );
  }

  private async revoke(sessionId: string): Promise<void> {
    await this.db.authSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
