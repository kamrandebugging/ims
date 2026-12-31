import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { messageSchema } from '@ims/contracts';
import { createPrismaClient, type PrismaClient, withInstitute } from '@ims/db';
import { deriveKey, open } from '@ims/server';
import { Redis } from 'ioredis';
import type { Server } from 'node:http';
import { afterAll, beforeAll } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { hashPassword } from '../src/auth/password.js';
import { configureApp } from '../src/configure-app.js';
import { readEnv } from '../src/env.js';
import { loginScenarios, type World } from '../src/testing/login-scenarios.js';

/** The same scenarios as the unit tests, against PostgreSQL through PgBouncer and Redis. */
const base = readEnv();
// Its own Redis database, which these tests empty between cases.
const env = {
  ...base,
  CACHE_REDIS_URL: `${base.CACHE_REDIS_URL}/12`,
  LOG_LEVEL: 'silent' as const,
};
const messageKey = deriveKey(env.MESSAGE_SECRET, 'message');

let app: INestApplication<Server>;
let db: PrismaClient;
let redis: Redis;
const instituteOf = new Map<string, string>();

beforeAll(async () => {
  db = createPrismaClient(env.DATABASE_URL);
  redis = new Redis(env.CACHE_REDIS_URL);
  const module = await Test.createTestingModule({ imports: [AppModule.register(env)] }).compile();
  app = configureApp(module.createNestApplication<INestApplication<Server>>());
  await app.init();
});

afterAll(async () => {
  await app.close();
  redis.disconnect();
  await db.$disconnect();
});

const world: World = {
  app: () => app,
  async addPerson(role, password) {
    const person = {
      id: randomUUID(),
      email: `${randomUUID()}@example.test`,
      // Never a real number: nothing in Pakistan starts with +920.
      phone: `+9200${String(randomInt(10_000_000)).padStart(7, '0')}`,
    };
    const passwordHash = password && (await hashPassword(password));
    await db.user.create({ data: { ...person, name: 'Test person', passwordHash } });
    if (role) {
      const tenantId = randomUUID();
      instituteOf.set(person.id, tenantId);
      await withInstitute(db, tenantId, async (tx) => {
        await tx.tenant.create({
          data: { id: tenantId, name: 'Test institute', slug: `test-${tenantId}`, type: 'academy' },
        });
        await tx.membership.create({
          data: { tenantId, userId: person.id, role, status: 'active' },
        });
      });
    }
    return person;
  },
  async changeRole(person, role) {
    const tenantId = instituteOf.get(person.id)!;
    await withInstitute(db, tenantId, (tx) =>
      tx.membership.updateMany({ where: { userId: person.id }, data: { role } }),
    );
  },
  async messagesTo(recipient) {
    const found = [];
    for (const [userId, tenantId] of instituteOf) {
      const user = await db.user.findUnique({ where: { id: userId } });
      if (user?.phone !== recipient && user?.email !== recipient) continue;
      const events = await withInstitute(db, tenantId, (tx) =>
        tx.outboxEvent.findMany({ orderBy: { id: 'asc' } }),
      );
      for (const event of events) {
        const { sealed } = event.payload as { sealed: string };
        found.push(messageSchema.parse(JSON.parse(open(messageKey, sealed))));
      }
    }
    return found;
  },
  expireCodes: (phone) =>
    db.loginCode.updateMany({ where: { recipient: phone }, data: { expiresAt: new Date(0) } }),
  resetLimits: () => redis.flushdb(),
  async stored(person) {
    const user = await db.user.findUnique({ where: { id: person.id } });
    const codes = await db.loginCode.findMany({ where: { recipient: person.phone } });
    const events = await withInstitute(db, instituteOf.get(person.id)!, (tx) =>
      tx.outboxEvent.findMany(),
    );
    return JSON.stringify([user, codes, events], null, 1);
  },
};

loginScenarios(world);
