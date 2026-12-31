import { type Message, messageSchema } from '@ims/contracts';
import type { PrismaClient } from '@ims/db';
import { open } from '@ims/server';
import { UnrecoverableError } from 'bullmq';
import type { Redis } from 'ioredis';
import { instituteProcessor } from '../queue/institute-processor.js';
import type { MessageProvider } from './message-provider.js';

const WEEK = 7 * 24 * 60 * 60;
/** Shorter than the time after which the queue runs a stopped job again. */
const CLAIM_SECONDS = 20;

function read(key: Buffer, sealed: unknown) {
  try {
    return messageSchema.parse(JSON.parse(open(key, String(sealed))));
  } catch {
    // Retrying cannot repair it. The reason is not logged: it could repeat the content.
    throw new UnrecoverableError('The message cannot be read.');
  }
}

/** Tries the phone first. When that fails and there is an email address, uses it. */
async function deliver(provider: MessageProvider, message: Message): Promise<void> {
  const { fallback, ...first } = message;
  try {
    await provider.send(first);
  } catch (error) {
    if (!fallback) throw error;
    await provider.send({ ...first, to: { email: fallback } });
  }
}

/**
 * Delivers one queued message. The event is claimed before it is sent, so two runs of the
 * same job, also at the same moment, send it once.
 */
export const messageProcessor = (
  db: PrismaClient,
  redis: Pick<Redis, 'set' | 'del'>,
  provider: MessageProvider,
  key: Buffer,
) =>
  instituteProcessor(db, async ({ data }) => {
    const message = read(key, data.payload['sealed']);
    const sent = `message:sent:${data.eventId}`;
    if (!(await redis.set(sent, '1', 'EX', CLAIM_SECONDS, 'NX'))) return;
    try {
      await deliver(provider, message);
    } catch (error) {
      // Free again, so the retry of the queue can send it.
      await redis.del(sent);
      throw error;
    }
    await redis.set(sent, '1', 'EX', WEEK);
  });
