import { Inject, Injectable } from '@nestjs/common';
import type { CodeRequest, CodeVerify } from '@ims/contracts';
import { PrismaClient } from '@ims/db';
import { invalidCode } from './errors.js';
import { readIdentifier } from './identifier.js';
import { LoginCodes } from './login-codes.js';
import { LIMITS, RateLimiter } from './rate-limiter.js';
import { contactOf, familyMemberships } from './staff.js';
import { SessionService, type Tokens } from '../session/session.service.js';

/**
 * The login of parents and students: a code to the phone number. It never gives access to
 * a staff role, which needs the password and the second step.
 */
@Injectable()
export class CodeLoginService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(LoginCodes) private readonly codes: LoginCodes,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  /** Sends a code when the number belongs to a parent or student. The caller cannot tell. */
  async request({ phone }: CodeRequest, address: string): Promise<void> {
    const number = phoneOf(phone);
    await this.limiter.attempt(LIMITS.codeRequestAddress, address);
    await this.limiter.attempt(LIMITS.codeRequestPhone, number);

    const user = await this.db.user.findUnique({ where: { phone: number } });
    if (!user) return;
    const [first] = await familyMemberships(this.db, user.id);
    if (!first) return;

    // Their institute pays for the message.
    await this.codes.send(contactOf(user), 'sign_in', first.tenantId);
  }

  /** Signs the person in with the newest code, once. */
  async verify({ phone, code }: CodeVerify, address: string): Promise<Tokens> {
    const number = phoneOf(phone);
    await this.limiter.attempt(LIMITS.codeVerifyAddress, address);
    await this.limiter.attempt(LIMITS.codeVerifyPhone, number);

    if (!(await this.codes.use(number, 'sign_in', code))) throw invalidCode();
    const user = await this.db.user.findUnique({ where: { phone: number } });
    // Asked again: the person may have been removed since the code was sent.
    if (!user || (await familyMemberships(this.db, user.id)).length === 0) throw invalidCode();

    await this.limiter.clear(LIMITS.codeVerifyPhone, number);
    return this.sessions.start(user.id, 'code');
  }
}

/** The stored form of the number. The request shape allows no email address here. */
function phoneOf(text: string): string {
  return (readIdentifier(text) as { phone: string }).phone;
}
