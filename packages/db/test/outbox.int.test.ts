import { QUEUE_NAMES } from '@ims/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addOutboxEvent,
  createPrismaClient,
  type Prisma,
  type PrismaClient,
} from '../src/index.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

const instituteA = randomUUID();
const instituteB = randomUUID();
const event = (tenantId: string) => ({
  queue: 'messages' as const,
  tenantId,
  type: 'test.saved',
  payload: { studentId: '1' },
});

const actAs = (tx: Prisma.TransactionClient, tenantId: string) =>
  tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;

const rollback = new Error('rollback');
/** Runs the work as one institute and keeps nothing, so no test leaves rows behind. */
async function asInstitute(tenantId: string, work: (tx: Prisma.TransactionClient) => unknown) {
  await db
    .$transaction(async (tx) => {
      await actAs(tx, tenantId);
      await work(tx);
      throw rollback;
    })
    .catch((error: unknown) => {
      if (error !== rollback) throw error;
    });
}

describe('outbox_events keeps institutes apart', () => {
  it('has Row-Level Security enabled and forced', async () => {
    const rows = await db.$queryRaw<object[]>`
      SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced
      FROM pg_class WHERE oid = 'public.outbox_events'::regclass`;
    expect(rows).toEqual([{ enabled: true, forced: true }]);
  });

  it('shows an event to its own institute only', async () => {
    await asInstitute(instituteA, async (tx) => {
      const id = await addOutboxEvent(tx, event(instituteA));
      expect(await tx.outboxEvent.findUnique({ where: { id } })).toMatchObject({
        tenantId: instituteA,
        publishedAt: null,
      });

      await actAs(tx, instituteB);
      expect(await tx.outboxEvent.findUnique({ where: { id } })).toBeNull();
      expect(await tx.outboxEvent.count({ where: { tenantId: instituteA } })).toBe(0);
    });
  });

  it('refuses an event written for another institute', async () => {
    await expect(
      asInstitute(instituteA, (tx) => addOutboxEvent(tx, event(instituteB))),
    ).rejects.toThrow(/row-level security/);
  });

  it('fails instead of answering when no institute is set', async () => {
    await expect(db.outboxEvent.findMany()).rejects.toThrow(/app\.tenant_id|type uuid/);
  });

  it.each(['UPDATE outbox_events SET type = type', 'DELETE FROM outbox_events'])(
    'does not let the application run "%s"',
    async (statement) => {
      await expect(
        asInstitute(instituteA, (tx) => tx.$executeRawUnsafe(statement)),
      ).rejects.toThrow(/permission denied/);
    },
  );

  it('keeps nothing when the business change is rolled back', async () => {
    let id = '';
    await asInstitute(instituteA, async (tx) => {
      id = await addOutboxEvent(tx, event(instituteA));
    });
    await asInstitute(instituteA, async (tx) => {
      expect(await tx.outboxEvent.findUnique({ where: { id } })).toBeNull();
    });
  });

  it('accepts every queue and no other', async () => {
    await asInstitute(instituteA, async (tx) => {
      for (const queue of QUEUE_NAMES) await addOutboxEvent(tx, { ...event(instituteA), queue });
    });
    await expect(
      asInstitute(
        instituteA,
        (tx) => tx.$executeRaw`
          INSERT INTO outbox_events (tenant_id, queue, type, payload)
          VALUES (${instituteA}::uuid, 'other', 'test.saved', '{}')`,
      ),
    ).rejects.toThrow(/outbox_events_queue_check/);
  });
});

describe('the relay role', () => {
  const asRelay = (tx: Prisma.TransactionClient) => tx.$executeRaw`SET LOCAL ROLE ims_relay`;

  it('sees every institute, only after the application asks for it', async () => {
    await asInstitute(instituteA, async (tx) => {
      const id = await addOutboxEvent(tx, event(instituteA));
      await actAs(tx, instituteB);
      expect(await tx.outboxEvent.count({ where: { id } })).toBe(0);

      await asRelay(tx);
      expect(await tx.outboxEvent.count({ where: { id } })).toBe(1);
    });
  });

  it.each([
    'UPDATE outbox_events SET payload = payload',
    'DELETE FROM outbox_events',
    `INSERT INTO outbox_events (tenant_id, queue, type, payload)
     VALUES (uuidv7(), 'messages', 'test.saved', '{}')`,
  ])('cannot run "%s"', async (statement) => {
    await expect(
      asInstitute(instituteA, async (tx) => {
        await asRelay(tx);
        await tx.$executeRawUnsafe(statement);
      }),
    ).rejects.toThrow(/permission denied/);
  });
});
