import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { SignedUp, Signup, SignupCode } from '@ims/contracts';
import { type Prisma, PrismaClient, recordAudit, withInstitute } from '@ims/db';
import { LogContext } from '@ims/server';
import { invalidCode } from '../auth/errors.js';
import { phoneOf } from '../auth/identifier.js';
import { LoginCodes } from '../auth/login-codes.js';
import { checkPassword, hashPassword, requireGoodPassword } from '../auth/password.js';
import { LIMITS, RateLimiter } from '../auth/rate-limiter.js';
import { accountExists, invalidPhone, slugTaken } from './errors.js';

/** A new owner proves the phone number, then gets a complete institute or nothing. */
@Injectable()
export class SignupService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(LoginCodes) private readonly codes: LoginCodes,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  /** Sends a code to any number. The answer does not say whether it has an account. */
  async requestCode({ phone }: SignupCode, address: string): Promise<void> {
    const number = storedPhone(phone);
    await this.limiter.attempt(LIMITS.signupCodeAddress, address);
    await this.limiter.attempt(LIMITS.signupCodePhone, number);
    // There is no institute yet, so the message gets an id of its own.
    await this.codes.send({ to: { phone: number } }, 'sign_up', randomUUID());
  }

  async signUp(input: Signup, address: string): Promise<SignedUp> {
    const number = storedPhone(input.phone);
    await this.limiter.attempt(LIMITS.signupAddress, address);
    await this.limiter.attempt(LIMITS.signupPhone, number);
    requireGoodPassword(input.password);

    const codeId = await this.codes.check(number, 'sign_up', input.code);
    if (!codeId) throw invalidCode();
    await this.limiter.attempt(LIMITS.signupDay, number);

    const known = await this.db.user.findUnique({ where: { phone: number } });
    // The number alone never opens or changes an account that has a password.
    if (known?.passwordHash && !(await checkPassword(known.passwordHash, input.password))) {
      throw accountExists();
    }
    const passwordHash = known?.passwordHash ?? (await hashPassword(input.password));

    const tenantId = randomUUID();
    const created = await withInstitute(this.db, tenantId, async (tx) => {
      // In the same transaction, so a refused sign-up leaves the code usable.
      if (!(await this.codes.claim(tx, codeId))) throw invalidCode();

      const institute = await this.createInstitute(tx, tenantId, input.institute);
      const branch = await tx.branch.create({
        data: { tenantId, name: input.branch.name, city: input.branch.city ?? null },
        select: { id: true, name: true },
      });
      const userId = known
        ? known.id
        : (await tx.user.create({ data: { name: input.ownerName, phone: number, passwordHash } }))
            .id;
      if (known && !known.passwordHash) {
        // A parent or student so far, who logged in with a code only.
        await tx.user.update({ where: { id: known.id }, data: { passwordHash } });
      }
      await tx.membership.create({
        data: { tenantId, userId, role: 'owner', status: 'active', allBranches: true },
      });
      await recordAudit(tx, {
        tenantId,
        actor: { type: 'user', userId },
        action: 'institute.create',
        recordType: 'institute',
        recordId: tenantId,
        after: { ...input.institute, branch: branch.name },
        requestId: this.logs.requestId(),
      });
      return { institute, branch };
    });
    await this.limiter.clear(LIMITS.signupPhone, number);
    return created;
  }

  /** The database adds the default roles. */
  private async createInstitute(
    tx: Prisma.TransactionClient,
    id: string,
    data: Signup['institute'],
  ) {
    try {
      return await tx.tenant.create({
        data: { id, ...data },
        select: { id: true, name: true, slug: true, type: true },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw slugTaken();
      throw error;
    }
  }
}

/** Refused here, so that a wrong number is an input error and not a database error. */
function storedPhone(text: string): string {
  const number = phoneOf(text);
  if (!/^\+92\d{9,10}$/.test(number)) throw invalidPhone();
  return number;
}
