import { Inject, Injectable } from '@nestjs/common';
import type { ResetPassword } from '@ims/contracts';
import { PrismaClient, withInstitute } from '@ims/db';
import { AppError, randomToken, sha256 } from '@ims/server';
import { ENV, type Env } from '../env.js';
import { readIdentifier } from './identifier.js';
import { Keys } from './keys.js';
import { queueMessage } from './login-codes.js';
import { SessionService } from '../session/session.service.js';
import { hashPassword, passwordProblem } from './password.js';
import { LIMITS, RateLimiter } from './rate-limiter.js';
import { contactOf, staffMemberships } from './staff.js';

export const LINK_MINUTES = 30;

const invalidLink = () =>
  new AppError({
    status: 400,
    code: 'INVALID_RESET_LINK',
    title: 'Link not accepted',
    detail: 'This link is wrong, already used or too old. Ask for a new one.',
  });

@Injectable()
export class PasswordResetService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Keys) private readonly keys: Keys,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  /** Sends a link to a staff account. The caller learns nothing about who has one. */
  async forgot(identifier: string, address: string): Promise<void> {
    const who = readIdentifier(identifier);
    await this.limiter.attempt(LIMITS.resetAddress, address);
    await this.limiter.attempt(LIMITS.resetAccount, 'email' in who ? who.email : who.phone);

    const user = await this.db.user.findUnique({ where: who });
    if (!user) return;
    const [first] = await staffMemberships(this.db, user.id);
    if (!first) return;

    const token = randomToken();
    await withInstitute(this.db, first.tenantId, async (tx) => {
      // Only the newest link works.
      await tx.passwordReset.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.passwordReset.create({
        data: {
          userId: user.id,
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + LINK_MINUTES * 60_000),
        },
      });
      await queueMessage(tx, this.keys, first.tenantId, 'password.reset', {
        ...contactOf(user),
        template: 'password_reset',
        // After "#" the token never reaches a server log.
        values: { link: `${this.env.WEB_URL}/reset-password#${token}`, minutes: `${LINK_MINUTES}` },
      });
    });
  }

  /** Sets the new password. The second step stays required, and older logins stop. */
  async reset({ token, password }: ResetPassword, address: string): Promise<void> {
    await this.limiter.attempt(LIMITS.resetAddress, address);
    const problem = passwordProblem(password);
    // Checked before the link is used up, so the person can try another password.
    if (problem) {
      throw new AppError({
        status: 422,
        code: 'WEAK_PASSWORD',
        title: 'Password not accepted',
        detail: problem,
      });
    }
    const found = await this.db.passwordReset.findUnique({ where: { tokenHash: sha256(token) } });
    if (!found || found.usedAt || found.expiresAt <= new Date()) throw invalidLink();
    const passwordHash = await hashPassword(password);

    await this.db.$transaction(async (tx) => {
      const claimed = await tx.passwordReset.updateMany({
        where: { id: found.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) throw invalidLink();
      await tx.user.update({
        where: { id: found.userId },
        data: { passwordHash, passwordChangedAt: new Date() },
      });
      await tx.trustedDevice.deleteMany({ where: { userId: found.userId } });
    });
    await this.sessions.endAll(found.userId);
  }
}
