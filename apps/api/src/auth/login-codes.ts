import { Inject, Injectable } from '@nestjs/common';
import type { Message } from '@ims/contracts';
import { addOutboxEvent, PrismaClient, withInstitute } from '@ims/db';
import { keyedHash, sameText, seal } from '@ims/server';
import { randomInt } from 'node:crypto';
import { Keys } from './keys.js';
import { addressOf, type Contact } from './staff.js';

export const CODE_MINUTES = 5;
/** Wrong tries allowed for one code. */
export const CODE_TRIES = 5;

type Purpose = 'second_factor' | 'sign_in' | 'sign_up';
type Transaction = Parameters<Parameters<typeof withInstitute>[2]>[0];

/** Puts a message on its way, inside a transaction of the institute that pays for it. */
export async function queueMessage(
  tx: Transaction,
  keys: Keys,
  tenantId: string,
  type: string,
  message: Message,
): Promise<void> {
  await addOutboxEvent(tx, {
    queue: 'messages',
    type,
    tenantId,
    // Encrypted: the outbox and the queue never hold a code or a phone number.
    payload: { sealed: seal(keys.message, JSON.stringify(message)) },
  });
}

/** One-time codes sent in a message. */
@Injectable()
export class LoginCodes {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Keys) private readonly keys: Keys,
  ) {}

  /** Makes a new code, cancels the earlier ones and queues the message. */
  async send(contact: Contact, purpose: Purpose, tenantId: string): Promise<void> {
    const recipient = addressOf(contact);
    const code = randomInt(1_000_000).toString().padStart(6, '0');

    await withInstitute(this.db, tenantId, async (tx) => {
      await tx.loginCode.updateMany({
        where: { recipient, purpose, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.loginCode.create({
        data: {
          recipient,
          purpose,
          codeHash: this.hash(purpose, recipient, code),
          expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
        },
      });
      await queueMessage(tx, this.keys, tenantId, 'login.code', {
        ...contact,
        template: 'login_code',
        values: { code, minutes: `${CODE_MINUTES}` },
      });
    });
  }

  /** True once, for the newest code, in time and within the allowed tries. */
  async use(recipient: string, purpose: Purpose, code: string): Promise<boolean> {
    const id = await this.check(recipient, purpose, code);
    return id !== null && this.claim(this.db, id);
  }

  /** Counts a try and returns the id of the code when it is right. It is not used up yet. */
  async check(recipient: string, purpose: Purpose, code: string): Promise<string | null> {
    const found = await this.db.loginCode.findFirst({
      where: { recipient, purpose, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!found) return null;

    // The try is counted before the code is compared, so parallel guesses cannot pass the limit.
    const counted = await this.db.loginCode.updateMany({
      where: { id: found.id, usedAt: null, attempts: { lt: CODE_TRIES } },
      data: { attempts: { increment: 1 } },
    });
    if (counted.count !== 1) return null;
    return sameText(found.codeHash, this.hash(purpose, recipient, code)) ? found.id : null;
  }

  /**
   * Uses up a checked code. Two requests with the same code at the same moment: only one
   * gets it. In a transaction that fails, the code stays usable.
   */
  async claim(db: Pick<Transaction, 'loginCode'>, id: string): Promise<boolean> {
    const used = await db.loginCode.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return used.count === 1;
  }

  private hash(purpose: Purpose, recipient: string, code: string): string {
    return keyedHash(this.keys.code, `${purpose}:${recipient}:${code}`);
  }
}
