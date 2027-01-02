import { randomUUID } from 'node:crypto';
import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { messageSchema } from '@ims/contracts';
import { PrismaClient } from '@ims/db';
import { deriveKey, open, PaymentProviders, Storage } from '@ims/server';
import { Redis } from 'ioredis';
import type { Server } from 'node:http';
import { afterAll, beforeAll } from 'vitest';
import { AppModule } from '../app.module.js';
import { hashPassword } from '../auth/password.js';
import { configureApp } from '../configure-app.js';
import { readEnv } from '../env.js';
import { testEnv } from '../test-env.js';
import { FakeDb } from './fake-db.js';
import { FakeRedis } from './fake-redis.js';
import { FakeStorage } from './fake-storage.js';
import type { AuditRow, InstituteWorld } from './institute-scenarios.js';
import { TestGateway } from './test-gateway.js';

type World = InstituteWorld;

/** The app with a database and Redis in memory. */
export async function createFakeApp(
  db: FakeDb,
  cache: object,
  controllers: Type[] = [],
  storage = new FakeStorage(),
) {
  const module = await Test.createTestingModule({
    imports: [AppModule.register(readEnv(testEnv))],
    controllers,
  })
    .overrideProvider(PrismaClient)
    .useValue(db)
    .overrideProvider(Redis)
    .useValue(cache)
    .overrideProvider(PaymentProviders)
    .useValue(new PaymentProviders([new TestGateway(), new TestGateway('second_gateway')]))
    .overrideProvider(Storage)
    .useValue(storage)
    .compile();
  const created = configureApp(
    module.createNestApplication<INestApplication<Server>>({ rawBody: true }),
  );
  await created.init();
  return created;
}

/** What the scenarios need, for unit tests. One app for the whole test file. */
export function createFakeWorld(controllers: Type[] = []): World & { db: FakeDb } {
  const db = new FakeDb();
  const redis = new FakeRedis();
  const storage = new FakeStorage();
  const messageKey = deriveKey(testEnv.MESSAGE_SECRET, 'message');
  let app: INestApplication<Server>;
  let people = 0;

  beforeAll(async () => {
    app = await createFakeApp(db, redis, controllers, storage);
  });
  afterAll(() => app.close());

  const messageOf = (row: Record<string, unknown>) => {
    const { sealed } = row['payload'] as { sealed: string };
    return messageSchema.parse(JSON.parse(open(messageKey, sealed)));
  };

  const messages = () =>
    db.outboxEvent.rows.filter((row) => row['queue'] === 'messages').map(messageOf);

  const addToInstitute: World['addToInstitute'] = async (person, role) => {
    const tenantId = randomUUID();
    await db.addMembership(person.id, tenantId, role);
    return tenantId;
  };

  const world: World & { db: FakeDb } = {
    db,
    app: () => app,
    async addMember(tenantId, role, branches) {
      const person = await world.addPerson(null, null);
      await db.membership.create({
        data: {
          userId: person.id,
          tenantId,
          role,
          status: 'active',
          allBranches: branches === 'all',
          branches: branches === 'all' ? [] : branches.map((branchId) => ({ branchId })),
        },
      });
      return person;
    },
    atStorage: (method, link, content, contentType) =>
      Promise.resolve(storage.request(method, link, content, contentType)),
    auditRows: (tenantId) =>
      Promise.resolve(
        db.auditLog.rows.filter((row) => row['tenantId'] === tenantId) as unknown as AuditRow[],
      ),
    async addPerson(role, password) {
      people += 1;
      const person = {
        id: randomUUID(),
        email: `person-${people}@example.test`,
        // Never a real number: nothing in Pakistan starts with +920.
        phone: `+9200${String(people).padStart(7, '0')}`,
      };
      const passwordHash = password && (await hashPassword(password));
      await db.user.create({ data: { ...person, name: 'Test person', passwordHash } });
      if (role) await addToInstitute(person, role);
      return person;
    },
    addToInstitute,
    assignRole(person, roleId) {
      for (const membership of db.memberships) {
        if (membership.userId === person.id) membership.roleId = roleId;
      }
      return Promise.resolve();
    },
    auditActions(person) {
      const mine = db.memberships.filter((m) => m.userId === person.id).map((m) => m.tenantId);
      const entries = db.auditLog.rows.filter((row) => mine.includes(row['tenantId'] as string));
      return Promise.resolve(entries.map((row) => row['action'] as string));
    },
    changeRole(person, role) {
      for (const membership of db.memberships) {
        if (membership.userId === person.id) membership.role = role;
      }
      return Promise.resolve();
    },
    removeFromInstitute(person, tenantId) {
      for (const membership of db.memberships) {
        if (membership.userId !== person.id) continue;
        if (!tenantId || membership.tenantId === tenantId) membership.status = 'disabled';
      }
      return Promise.resolve();
    },
    setSessions: (person, times) =>
      db.authSession.updateMany({ where: { userId: person.id }, data: times }),
    setUsedTokens(person, usedAt) {
      const sessions = db.authSession.rows.filter((row) => row['userId'] === person.id);
      const ids = new Set(sessions.map((row) => row['id']));
      for (const row of db.refreshToken.rows) {
        if (ids.has(row['sessionId']) && row['usedAt']) row['usedAt'] = usedAt;
      }
      return Promise.resolve();
    },
    expireCodes: (phone) =>
      db.loginCode.updateMany({ where: { recipient: phone }, data: { expiresAt: new Date(0) } }),
    messagesTo(recipient) {
      const all = messages();
      return Promise.resolve(all.filter(({ to }) => Object.values(to)[0] === recipient));
    },
    linkMessages(contact) {
      const all = messages();
      return Promise.resolve(all.filter(({ to }) => Object.values(to)[0] === contact));
    },
    account(phone) {
      const row = db.user.rows.find((user) => user['phone'] === phone);
      if (!row) return Promise.resolve(null);
      const passwordHash = (row['passwordHash'] ?? null) as string | null;
      return Promise.resolve({ id: row['id'] as string, passwordHash });
    },
    auditOf(tenantId) {
      const entries = db.auditLog.rows.filter((row) => row['tenantId'] === tenantId);
      return Promise.resolve(entries.map((row) => row['action'] as string));
    },
    setFeature: (tenantId, feature, enabled) =>
      db.tenantFeature.updateMany({ where: { tenantId, feature }, data: { enabled } }),
    resetLimits: () => redis.flushdb(),
    stored: () =>
      Promise.resolve(
        JSON.stringify(
          [db.user.rows, db.loginCode.rows, db.outboxEvent.rows, db.refreshToken.rows],
          null,
          1,
        ),
      ),
  };
  return world;
}
