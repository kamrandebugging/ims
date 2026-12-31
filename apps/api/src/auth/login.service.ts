import { Inject, Injectable } from '@nestjs/common';
import type { Login, LoginResult, SecondFactor } from '@ims/contracts';
import { PrismaClient } from '@ims/db';
import { AppError, open, randomToken, seal, sha256 } from '@ims/server';
import { invalidCode, invalidLogin, startAgain } from './errors.js';
import { readIdentifier } from './identifier.js';
import { Keys } from './keys.js';
import { LoginCodes } from './login-codes.js';
import { checkPassword } from './password.js';
import { LIMITS, RateLimiter } from './rate-limiter.js';
import { addressOf, contactOf, secondStepOf, staffMemberships, type SecondStep } from './staff.js';
import { readTicket, signTicket, type Ticket } from './ticket.js';
import { authenticatorUri, matchTotp, newAuthenticatorSecret } from './totp.js';
import { SessionService, type Tokens } from '../session/session.service.js';

/** How long a device is not asked for the second step again. */
export const TRUSTED_DAYS = 30;

/** The two steps of a staff login. A session starts only when both are passed. */
@Injectable()
export class LoginService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Keys) private readonly keys: Keys,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(LoginCodes) private readonly codes: LoginCodes,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  /** Step one: the password. It never signs anyone in from a device that is not trusted. */
  async login(
    { identifier, password }: Login,
    address: string,
    deviceToken: string | undefined,
  ): Promise<LoginResult & { tokens?: Tokens }> {
    const who = readIdentifier(identifier);
    const account = 'email' in who ? who.email : who.phone;
    await this.limiter.attempt(LIMITS.loginAddress, address);
    await this.limiter.attempt(LIMITS.loginAccount, account);

    const user = await this.db.user.findUnique({ where: who });
    // Otherwise the email and the phone number would each give five tries.
    if (user) await this.limiter.attempt(LIMITS.loginPerson, user.id);
    // Checked also without an account, so both answers take the same time.
    const correct = await checkPassword(user?.passwordHash, password);
    if (!user || !correct) throw invalidLogin();

    const memberships = await staffMemberships(this.db, user.id);
    const [first] = memberships;
    if (!first) throw invalidLogin();
    const method = secondStepOf(memberships);

    if (await this.isTrusted(user.id, method, deviceToken)) {
      await this.limiter.clear(LIMITS.loginAccount, account);
      await this.limiter.clear(LIMITS.loginPerson, user.id);
      return { status: 'signed_in', tokens: await this.sessions.start(user.id, 'password') };
    }

    const ticket = signTicket(this.keys.ticket, {
      userId: user.id,
      method,
      passwordAt: user.passwordChangedAt?.getTime() ?? 0,
    });
    if (method === 'message_code') {
      await this.codes.send(contactOf(user), 'second_factor', first.tenantId);
      return { status: 'second_factor', method, ticket };
    }
    const authenticator = await this.db.authenticator.findUnique({ where: { userId: user.id } });
    const status = authenticator?.confirmedAt ? 'second_factor' : 'set_up_authenticator';
    return { status, method, ticket };
  }

  /** Gives a new key to a person who has no confirmed authenticator yet. */
  async setUpAuthenticator(ticketText: string): Promise<{ secret: string; uri: string }> {
    const { ticket, user } = await this.readStep(ticketText);
    if (ticket.method !== 'authenticator') throw startAgain();

    const existing = await this.db.authenticator.findUnique({ where: { userId: user.id } });
    if (existing?.confirmedAt) {
      // Otherwise a stolen password would be enough to replace the second factor.
      throw new AppError({
        status: 409,
        code: 'AUTHENTICATOR_EXISTS',
        title: 'Already set up',
        detail: 'This account already has an authenticator app.',
      });
    }
    const secret = newAuthenticatorSecret();
    const sealedSecret = seal(this.keys.authenticator, secret);
    await this.db.authenticator.upsert({
      where: { userId: user.id },
      create: { userId: user.id, sealedSecret },
      update: { sealedSecret },
    });
    return { secret, uri: authenticatorUri(secret, addressOf(contactOf(user))) };
  }

  /** Step two: the code. Returns the token of a newly trusted device, when asked for. */
  async secondFactor(
    { ticket: ticketText, code, trustDevice }: SecondFactor,
    address: string,
  ): Promise<{ tokens: Tokens; deviceToken?: string }> {
    await this.limiter.attempt(LIMITS.secondFactorAddress, address);
    const { ticket, user } = await this.readStep(ticketText);
    await this.limiter.attempt(LIMITS.secondFactorAccount, user.id);

    const contact = contactOf(user);
    const correct =
      ticket.method === 'authenticator'
        ? await this.useAuthenticatorCode(user.id, code)
        : await this.codes.use(addressOf(contact), 'second_factor', code);
    if (!correct) throw invalidCode();

    await this.limiter.clear(LIMITS.secondFactorAccount, user.id);
    await this.limiter.clear(LIMITS.loginPerson, user.id);
    for (const account of [user.email, user.phone]) {
      if (account) await this.limiter.clear(LIMITS.loginAccount, account);
    }
    const tokens = await this.sessions.start(user.id, 'password');
    if (!trustDevice) return { tokens };

    const deviceToken = randomToken();
    await this.db.trustedDevice.create({
      data: {
        userId: user.id,
        tokenHash: sha256(deviceToken),
        method: ticket.method,
        expiresAt: new Date(Date.now() + TRUSTED_DAYS * 86_400_000),
      },
    });
    return { tokens, deviceToken };
  }

  /** The ticket, when it is genuine and the password has not changed since. */
  private async readStep(text: string) {
    const ticket: Ticket | null = readTicket(this.keys.ticket, text);
    const user = ticket && (await this.db.user.findUnique({ where: { id: ticket.userId } }));
    if (!ticket || !user || (user.passwordChangedAt?.getTime() ?? 0) !== ticket.passwordAt) {
      throw startAgain();
    }
    return { ticket, user };
  }

  private async useAuthenticatorCode(userId: string, code: string): Promise<boolean> {
    const found = await this.db.authenticator.findUnique({ where: { userId } });
    if (!found) return false;
    const secret = open(this.keys.authenticator, found.sealedSecret);
    const step = matchTotp(secret, code, found.lastUsedStep);
    if (step === null) return false;

    // Saved only if no other request used this step meanwhile.
    const saved = await this.db.authenticator.updateMany({
      where: {
        userId,
        sealedSecret: found.sealedSecret,
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
      },
      data: { lastUsedStep: step, confirmedAt: found.confirmedAt ?? new Date() },
    });
    return saved.count === 1;
  }

  private async isTrusted(userId: string, method: SecondStep, token: string | undefined) {
    if (!token) return false;
    const device = await this.db.trustedDevice.findUnique({
      where: { tokenHash: sha256(token) },
    });
    // A device trusted with a message code is not enough where an authenticator is required.
    return (
      device !== null &&
      device.userId === userId &&
      device.expiresAt > new Date() &&
      (device.method === 'authenticator' || method === 'message_code')
    );
  }
}
