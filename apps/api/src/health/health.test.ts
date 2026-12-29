import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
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
