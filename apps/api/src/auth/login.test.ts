import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { messageSchema } from '@ims/contracts';
import { PrismaClient } from '@ims/db';
import { deriveKey, open } from '@ims/server';
import { Redis } from 'ioredis';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module.js';
import { configureApp } from '../configure-app.js';
import { readEnv } from '../env.js';
import { testEnv } from '../test-env.js';
import { FakeDb } from '../testing/fake-db.js';
import { FakeRedis } from '../testing/fake-redis.js';
import { loginScenarios, type World } from '../testing/login-scenarios.js';
import { hashPassword } from './password.js';

const db = new FakeDb();
const redis = new FakeRedis();
const messageKey = deriveKey(testEnv.MESSAGE_SECRET, 'message');
let app: INestApplication<Server>;
let people = 0;

async function createApp(cache: object) {
  const module = await Test.createTestingModule({
    imports: [AppModule.register(readEnv(testEnv))],
  })
    .overrideProvider(PrismaClient)
    .useValue(db)
    .overrideProvider(Redis)
    .useValue(cache)
    .compile();
  const created = configureApp(module.createNestApplication<INestApplication<Server>>());
  await created.init();
  return created;
}

const world: World = {
  app: () => app,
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
    if (role) {
      db.memberships.push({ userId: person.id, tenantId: randomUUID(), role, status: 'active' });
    }
    return person;
  },
  changeRole(person, role) {
    for (const membership of db.memberships) {
      if (membership.userId === person.id) membership.role = role;
    }
    return Promise.resolve();
  },
  messagesTo(recipient) {
    const all = db.outboxEvent.rows.map((row) => {
      const { sealed } = row['payload'] as { sealed: string };
      return messageSchema.parse(JSON.parse(open(messageKey, sealed)));
    });
    return Promise.resolve(all.filter(({ to }) => Object.values(to)[0] === recipient));
  },
  expireCodes: (phone) =>
    db.loginCode.updateMany({ where: { recipient: phone }, data: { expiresAt: new Date(0) } }),
  resetLimits: () => redis.flushdb(),
  stored: () =>
    Promise.resolve(
      JSON.stringify([db.user.rows, db.loginCode.rows, db.outboxEvent.rows], null, 1),
    ),
};

beforeAll(async () => {
  app = await createApp(redis);
});

afterAll(() => app.close());

loginScenarios(world);

describe('when attempts cannot be counted', () => {
  it('refuses the login, so guessing is never free', async () => {
    const broken = {
      eval: () => Promise.reject(new Error('down')),
      del: () => Promise.reject(new Error('down')),
      disconnect: () => {},
    };
    const other = await createApp(broken);

    const response = await request(other.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'a@example.test', password: 'x' });

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('60');
    await other.close();
  });
});
