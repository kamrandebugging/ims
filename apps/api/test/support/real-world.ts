import { newPhone } from '../../src/testing/phone.js';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { messageSchema } from '@ims/contracts';
import { createPrismaClient, type PrismaClient, setFeature, withInstitute } from '@ims/db';
import { deriveKey, open, PaymentProviders } from '@ims/server';
import { Redis } from 'ioredis';
import type { Server } from 'node:http';
import { afterAll, beforeAll } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { hashPassword } from '../../src/auth/password.js';
import { configureApp } from '../../src/configure-app.js';
import { readEnv } from '../../src/env.js';
import { featureProbe } from '../../src/testing/feature-probe.js';
import type { InstituteWorld } from '../../src/testing/institute-scenarios.js';
import { permissionProbe } from '../../src/testing/permission-probe.js';
import { TestGateway } from '../../src/testing/test-gateway.js';

type World = InstituteWorld;

/**
 * What the scenarios need, with PostgreSQL through PgBouncer, Redis and storage. The
 * scenarios also run in memory as unit tests. Each test file needs its own Redis database,
 * because the files run at the same time.
 */
export function createRealWorld(redisDatabase: number): World {
  const base = readEnv();
  // Its own Redis database, which these tests empty between cases.
  const env = {
    ...base,
    CACHE_REDIS_URL: `${base.CACHE_REDIS_URL}/${redisDatabase}`,
    LOG_LEVEL: 'silent' as const,
  };
  const messageKey = deriveKey(env.MESSAGE_SECRET, 'message');

  let app: INestApplication<Server>;
  let db: PrismaClient;
  let redis: Redis;
  /** The institutes of the people these tests made, which RLS would otherwise hide. */
  const institutesOf = new Map<string, string[]>();

  beforeAll(async () => {
    db = createPrismaClient(env.DATABASE_URL);
    redis = new Redis(env.CACHE_REDIS_URL);
    const module = await Test.createTestingModule({
      imports: [AppModule.register(env)],
      controllers: [permissionProbe(), featureProbe()],
    })
      .overrideProvider(PaymentProviders)
      .useValue(new PaymentProviders([new TestGateway(), new TestGateway('second_gateway')]))
      .compile();
    app = configureApp(module.createNestApplication<INestApplication<Server>>({ rawBody: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    redis.disconnect();
    await db.$disconnect();
  });

  const addToInstitute: World['addToInstitute'] = async (person, role) => {
    const tenantId = randomUUID();
    await withInstitute(db, tenantId, async (tx) => {
      await tx.tenant.create({
        data: { id: tenantId, name: 'Test institute', slug: `test-${tenantId}`, type: 'academy' },
      });
      await tx.membership.create({
        data: { tenantId, userId: person.id, role, status: 'active' },
      });
    });
    institutesOf.set(person.id, [...(institutesOf.get(person.id) ?? []), tenantId]);
    return tenantId;
  };

  /** Changes the memberships of a person in one institute, or in all of theirs. */
  async function changeMemberships(
    userId: string,
    data: { role?: Parameters<World['changeRole']>[1]; status?: 'disabled' },
    only?: string,
  ) {
    for (const tenantId of only ? [only] : institutesOf.get(userId)!) {
      await withInstitute(db, tenantId, (tx) =>
        tx.membership.updateMany({ where: { userId }, data }),
      );
    }
  }

  const eventsOf = async (userId: string) => {
    const found = [];
    for (const tenantId of institutesOf.get(userId) ?? []) {
      found.push(...(await withInstitute(db, tenantId, (tx) => tx.outboxEvent.findMany())));
    }
    // Ids of version 7 are in the order of creation.
    return found.sort((a, b) => a.id.localeCompare(b.id));
  };

  const world: World = {
    app: () => app,
    async addPerson(role, password) {
      const person = {
        id: randomUUID(),
        email: `${randomUUID()}@example.test`,
        // Never a real number: nothing in Pakistan starts with +920.
        phone: newPhone(),
      };
      const passwordHash = password && (await hashPassword(password));
      await db.user.create({ data: { ...person, name: 'Test person', passwordHash } });
      institutesOf.set(person.id, []);
      if (role) await addToInstitute(person, role);
      return person;
    },
    addToInstitute,
    async addMember(tenantId, role, branches) {
      const person = await world.addPerson(null, null);
      await withInstitute(db, tenantId, async (tx) => {
        const allBranches = branches === 'all';
        const { id } = await tx.membership.create({
          data: { tenantId, userId: person.id, role, status: 'active', allBranches },
        });
        if (!allBranches) {
          await tx.membershipBranch.createMany({
            data: branches.map((branchId) => ({ tenantId, membershipId: id, branchId })),
          });
        }
      });
      institutesOf.set(person.id, [tenantId]);
      return person;
    },
    async atStorage(method, link, content, contentType) {
      const response = await fetch(link, {
        method,
        ...(content && { body: new Uint8Array(content) }),
        ...(contentType && { headers: { 'content-type': contentType } }),
      });
      return {
        status: response.status,
        content: Buffer.from(await response.arrayBuffer()),
        contentType: response.headers.get('content-type') ?? '',
      };
    },
    auditRows: (tenantId) =>
      withInstitute(db, tenantId, (tx) => tx.auditLog.findMany({ orderBy: { id: 'asc' } })),
    async assignRole(person, roleId) {
      for (const tenantId of institutesOf.get(person.id)!) {
        await withInstitute(db, tenantId, (tx) =>
          tx.membership.updateMany({ where: { userId: person.id }, data: { roleId } }),
        );
      }
    },
    async auditActions(person) {
      const actions: string[] = [];
      for (const tenantId of institutesOf.get(person.id)!) {
        const entries = await withInstitute(db, tenantId, (tx) => tx.auditLog.findMany());
        actions.push(...entries.map((entry) => entry.action));
      }
      return actions;
    },
    changeRole: (person, role) => changeMemberships(person.id, { role }),
    removeFromInstitute: (person, tenantId) =>
      changeMemberships(person.id, { status: 'disabled' }, tenantId),
    setSessions: (person, times) =>
      db.authSession.updateMany({ where: { userId: person.id }, data: times }),
    setUsedTokens: (person, usedAt) =>
      db.refreshToken.updateMany({
        where: { session: { userId: person.id }, usedAt: { not: null } },
        data: { usedAt },
      }),
    expireCodes: (phone) =>
      db.loginCode.updateMany({ where: { recipient: phone }, data: { expiresAt: new Date(0) } }),
    async messagesTo(recipient) {
      const found = [];
      for (const userId of institutesOf.keys()) {
        const user = await db.user.findUnique({ where: { id: userId } });
        if (user?.phone !== recipient && user?.email !== recipient) continue;
        for (const event of await eventsOf(userId)) {
          const { sealed } = event.payload as { sealed: string };
          found.push(messageSchema.parse(JSON.parse(open(messageKey, sealed))));
        }
      }
      return found;
    },
    linkMessages(contact) {
      return db.$transaction(async (tx) => {
        // These events belong to no institute, so they are read as the worker's relay does.
        await tx.$executeRaw`SET LOCAL ROLE ims_relay`;
        const events = await tx.$queryRaw<{ payload: { sealed: string } }[]>`
        SELECT payload FROM outbox_events WHERE queue = 'messages'
        ORDER BY id DESC LIMIT 200`;
        return events
          .flatMap(({ payload }) => {
            try {
              return [messageSchema.parse(JSON.parse(open(messageKey, payload.sealed)))];
            } catch {
              // Left by another test, with another key.
              return [];
            }
          })
          .filter(({ to }) => Object.values(to)[0] === contact)
          .reverse();
      });
    },
    account: (phone) =>
      db.user.findUnique({ where: { phone }, select: { id: true, passwordHash: true } }),
    auditOf: (tenantId) =>
      withInstitute(db, tenantId, async (tx) =>
        (await tx.auditLog.findMany()).map((entry) => entry.action),
      ),
    setFeature: (tenantId, feature, enabled) =>
      withInstitute(db, tenantId, (tx) =>
        setFeature(tx, { tenantId, actor: { type: 'worker' }, feature, enabled }),
      ),
    resetLimits: () => redis.flushdb(),
    async stored(person) {
      const user = await db.user.findUnique({ where: { id: person.id } });
      const codes = await db.loginCode.findMany({ where: { recipient: person.phone } });
      const tokens = await db.refreshToken.findMany({ where: { session: { userId: person.id } } });
      return JSON.stringify([user, codes, await eventsOf(person.id), tokens], null, 1);
    },
  };

  return world;
}
