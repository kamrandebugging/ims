import {
  type CanActivate,
  Controller,
  type ExecutionContext,
  Injectable,
  Post,
} from '@nestjs/common';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildDocument } from '../openapi/document.js';
import { createFakeWorld } from '../testing/fake-world.js';
import { Authenticated, RequiresRecentPassword, SignedWebhook } from './decorators.js';
import { SessionService } from './session.service.js';

@Injectable()
class SignatureGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { headers } = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | undefined> }>();
    return headers['x-signature'] === 'genuine';
  }
}

/** Endpoints that exist only in this test. */
@Controller('probe')
class ProbeController {
  /** Says nothing about access, as a new endpoint might. */
  @Post('plain')
  plain() {
    return { done: true };
  }

  @Post('sensitive')
  @Authenticated()
  @RequiresRecentPassword()
  sensitive() {
    return { done: true };
  }

  @Post('webhook')
  @SignedWebhook(SignatureGuard)
  webhook() {
    return { done: true };
  }
}

const world = createFakeWorld([ProbeController]);

/** Other companies call it without a cookie. It answers only to a correct signature. */
const WEBHOOK = '/api/v1/webhooks/payments/{provider}';

/** Every other endpoint of the app that can change something. */
function changingEndpoints() {
  const { paths } = buildDocument(world.app());
  expect(Object.keys(paths)).toContain(WEBHOOK);
  delete paths[WEBHOOK];
  return Object.entries(paths).flatMap(([path, operations]) =>
    (['post', 'put', 'patch', 'delete'] as const)
      .filter((method) => operations[method])
      .map((method) => ({ method, path })),
  );
}

const call = (method: 'post' | 'put' | 'patch' | 'delete', path: string, headers: object) =>
  request(world.app().getHttpServer())
    [method](path)
    .set(headers as Record<string, string>)
    .send({});

describe('forged requests', () => {
  const forged: [string, object][] = [
    ['marked cross-site', { 'sec-fetch-site': 'cross-site', 'x-ims-client': 'web' }],
    ['from another address', { origin: 'https://evil.example', 'x-ims-client': 'web' }],
    ['without the header of our web app', { 'sec-fetch-site': 'same-origin' }],
    ['sent by a plain form', {}],
  ];

  it.each(forged)('are refused on every changing endpoint when %s', async (_, headers) => {
    const endpoints = changingEndpoints().filter(({ path }) => !path.endsWith('/probe/webhook'));
    expect(endpoints.length).toBeGreaterThan(10);

    for (const { method, path } of endpoints) {
      const response = await call(method, path, headers);
      expect({ path, status: response.status, body: response.body as object }).toMatchObject({
        path,
        status: 403,
        body: { code: 'CSRF_REJECTED' },
      });
    }
  });

  it('are not suspected when they come from our own web app', async () => {
    const genuine: object[] = [
      { 'sec-fetch-site': 'same-origin', 'x-ims-client': 'web' },
      { 'sec-fetch-site': 'same-site', 'x-ims-client': 'web' },
      { origin: 'http://localhost:3000', 'x-ims-client': 'web' },
    ];
    for (const headers of genuine) {
      for (const { method, path } of changingEndpoints()) {
        const response = await call(method, path, headers);
        expect((response.body as { code?: string }).code).not.toBe('CSRF_REJECTED');
      }
    }
  });
});

describe('security headers', () => {
  it('are on every answer', async () => {
    const { headers } = await request(world.app().getHttpServer()).get('/api/v1/health');

    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['strict-transport-security']).toContain('max-age=');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(headers).not.toHaveProperty('x-powered-by');
  });
});

describe('a new endpoint', () => {
  const ours = { 'x-ims-client': 'web' };

  it('needs a session without asking for it', async () => {
    const response = await call('post', '/api/v1/probe/plain', ours);

    expect(response.status).toBe(401);
  });

  it('is closed to someone signed in until it declares access', async () => {
    const person = await world.addPerson('owner', null);
    const tokens = await world.app().get(SessionService).start(person.id, 'password');

    const cookie = `__Host-access=${tokens.access}`;
    const response = await call('post', '/api/v1/probe/plain', { ...ours, cookie });

    expect(response.body).toMatchObject({ status: 403, code: 'NOT_PERMITTED' });
  });

  it('is skipped by the checks only as a webhook with a true signature', async () => {
    const signed = { 'x-signature': 'genuine', 'sec-fetch-site': 'cross-site' };

    expect((await call('post', '/api/v1/probe/webhook', signed)).status).toBe(201);
    expect((await call('post', '/api/v1/probe/webhook', {})).status).toBe(403);
  });
});

describe('a sensitive action', () => {
  it('asks for the password again, and accepts it for a few minutes', async () => {
    const person = await world.addPerson('teacher', 'garden-bridge-64-دروازہ');
    const agent = (path: string, cookie: string, body: object) =>
      request(world.app().getHttpServer())
        .post(`/api/v1/${path}`)
        .set('x-ims-client', 'web')
        .set('cookie', cookie)
        .send(body);
    const login = await agent('auth/login', '', {
      identifier: person.email,
      password: 'garden-bridge-64-دروازہ',
    });
    const code = (await world.messagesTo(person.phone)).at(-1)!.values['code']!;
    const done = await agent('auth/login/second-factor', '', {
      ticket: (login.body as { ticket: string }).ticket,
      code,
    });
    const cookie = [done.headers['set-cookie'] ?? []].flat()[0]!.split(';')[0]!;

    const before = await agent('probe/sensitive', cookie, {});
    expect(before.body).toMatchObject({ status: 403, code: 'PASSWORD_REQUIRED' });

    await agent('auth/reauthenticate', cookie, { password: 'garden-bridge-64-دروازہ' });
    expect((await agent('probe/sensitive', cookie, {})).status).toBe(201);

    const later = new Date(Date.now() - 6 * 60_000);
    await world.db.authSession.updateMany({
      where: { userId: person.id },
      data: { reauthenticatedAt: later },
    });
    expect((await agent('probe/sensitive', cookie, {})).status).toBe(403);
  });
});
