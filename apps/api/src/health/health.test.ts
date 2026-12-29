import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@ims/db';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module.js';
import { configureApp } from '../configure-app.js';
import { readEnv } from '../env.js';
import { testEnv } from '../test-env.js';

describe('health', () => {
  let app: INestApplication<Server>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule.register(readEnv(testEnv))],
    }).compile();
    app = configureApp(module.createNestApplication<INestApplication<Server>>());
    await app.init();
  });

  afterAll(() => app.close());

  it('answers when the process is running', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', service: 'api' });
  });

  it('is not ready when the database is down, and does not say why', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health/ready');
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toContain('127.0.0.1');
  });
});

describe('readiness', () => {
  async function readyStatus(query: () => Promise<unknown>) {
    const module = await Test.createTestingModule({
      imports: [AppModule.register(readEnv(testEnv))],
    })
      .overrideProvider(PrismaClient)
      .useValue({ $queryRaw: query, $disconnect: () => Promise.resolve() })
      .compile();
    const app = configureApp(module.createNestApplication<INestApplication<Server>>());
    await app.init();
    const response = await request(app.getHttpServer()).get('/api/v1/health/ready');
    await app.close();
    return response.status;
  }

  it('is ready when the database answers', async () => {
    expect(await readyStatus(() => Promise.resolve([1]))).toBe(200);
  });

  const notAnError = 'closed' as unknown as Error;

  it('is not ready when the query fails without an error object', async () => {
    expect(await readyStatus(() => Promise.reject(notAnError))).toBe(503);
  });
});
