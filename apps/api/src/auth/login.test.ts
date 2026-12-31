import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { FakeDb } from '../testing/fake-db.js';
import { createFakeApp, createFakeWorld } from '../testing/fake-world.js';
import { loginScenarios } from '../testing/login-scenarios.js';

loginScenarios(createFakeWorld());

describe('when attempts cannot be counted', () => {
  it('refuses the login, so guessing is never free', async () => {
    const broken = {
      eval: () => Promise.reject(new Error('down')),
      del: () => Promise.reject(new Error('down')),
      disconnect: () => {},
    };
    const app = await createFakeApp(new FakeDb(), broken);

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('x-ims-client', 'web')
      .send({ identifier: 'a@example.test', password: 'x' });

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('60');
    await app.close();
  });
});
