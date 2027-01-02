import {
  Body,
  Controller,
  Get,
  type INestApplication,
  Module,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ApiCreatedResponse, ApiOkResponse, type OpenAPIObject } from '@nestjs/swagger';
import { listQuerySchema } from '@ims/contracts';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppModule } from '../app.module.js';
import { configureApp } from '../configure-app.js';
import { readEnv } from '../env.js';
import { testEnv } from '../test-env.js';
import { buildDocument, serveDocs } from './document.js';

const studentSchema = z.object({ name: z.string().min(1), age: z.number().int().optional() });

/** Stands for a future module, to prove that its shapes reach the document. */
@Controller('samples')
class ExampleController {
  @Get()
  @ApiOkResponse({ standardSchema: z.array(studentSchema) })
  list(@Query({ schema: listQuerySchema }) query: object) {
    return query;
  }

  @Post(':id')
  @ApiCreatedResponse({ standardSchema: studentSchema })
  create(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: studentSchema }) body: object,
  ) {
    return { id, body };
  }
}

@Module({ controllers: [ExampleController] })
class ExampleModule {}

async function createApp(environment: string) {
  const module = await Test.createTestingModule({
    imports: [AppModule.register(readEnv(testEnv)), ExampleModule],
  }).compile();
  const app = configureApp(module.createNestApplication<INestApplication<Server>>());
  serveDocs(app, environment);
  await app.init();
  return app;
}

describe('OpenAPI document', () => {
  let app: INestApplication<Server>;
  let document: OpenAPIObject;

  beforeAll(async () => {
    app = await createApp('development');
    document = buildDocument(app);
  });

  afterAll(() => app.close());

  it('lists every endpoint under /api/v1', () => {
    expect(Object.keys(document.paths).sort()).toEqual(
      [
        '/api/v1/academic-sessions',
        '/api/v1/leave-requests/{id}/approve',
        '/api/v1/leave-requests/{id}/reject',
        '/api/v1/leave-requests',
        '/api/v1/attendance/{id}/correction-message',
        '/api/v1/attendance/{id}',
        '/api/v1/sessions/{id}/attendance',
        '/api/v1/sessions',
        '/api/v1/sessions/{id}',
        '/api/v1/batches/{id}/enrollments',
        '/api/v1/enrollments/{id}/transfer',
        '/api/v1/enrollments/{id}/leave',
        '/api/v1/enrollments/{id}/fee',
        '/api/v1/enrollments/{id}/installments',
        '/api/v1/fee-plans',
        '/api/v1/invoices',
        '/api/v1/invoices/{id}',
        '/api/v1/invoices/{id}/fine',
        '/api/v1/invoices/generate',
        '/api/v1/invoices/jobs/{id}',
        '/api/v1/payments',
        '/api/v1/payments/{id}',
        '/api/v1/payments/{id}/receipt',
        '/api/v1/payments/cash',
        '/api/v1/payments/{id}/refunds',
        '/api/v1/payments/{id}/ledger',
        '/api/v1/refunds',
        '/api/v1/refunds/{id}/approve',
        '/api/v1/refunds/{id}/reject',
        '/api/v1/money-checks',
        '/api/v1/invoices/{id}/payment-links',
        '/api/v1/invoices/{id}/payment-links/{linkId}',
        '/api/v1/webhooks/payments/{provider}',
        '/api/v1/merchant-accounts',
        '/api/v1/merchant-accounts/{gateway}',
        '/api/v1/payments/cash/preview',
        '/api/v1/students/{id}/balance',
        '/api/v1/discounts',
        '/api/v1/discounts/{id}/approve',
        '/api/v1/discounts/{id}/end',
        '/api/v1/discounts/{id}/reject',
        '/api/v1/batches',
        '/api/v1/batches/{id}',
        '/api/v1/courses',
        '/api/v1/courses/{id}',
        '/api/v1/subjects',
        '/api/v1/subjects/{id}',
        '/api/v1/students/import',
        '/api/v1/jobs/{id}',
        '/api/v1/students/import/template',
        '/api/v1/students/import/{id}/students',
        '/api/v1/students/import/upload-url',
        '/api/v1/students/import/check',
        '/api/v1/students/documents/upload-url',
        '/api/v1/students/documents/{id}/complete',
        '/api/v1/students/{id}/documents',
        '/api/v1/students/{id}/guardians',
        '/api/v1/students/{id}/guardians/{guardianId}',
        '/api/v1/students',
        '/api/v1/students/{id}',
        '/api/v1/academic-sessions/{id}',
        '/api/v1/auth/institute',
        '/api/v1/auth/login',
        '/api/v1/auth/login/second-factor',
        '/api/v1/auth/logout',
        '/api/v1/auth/otp/request',
        '/api/v1/auth/otp/verify',
        '/api/v1/auth/password/forgot',
        '/api/v1/auth/password/reset',
        '/api/v1/auth/reauthenticate',
        '/api/v1/auth/refresh',
        '/api/v1/auth/totp/setup',
        '/api/v1/branches',
        '/api/v1/branches/{id}',
        '/api/v1/files/upload-url',
        '/api/v1/files/{id}/complete',
        '/api/v1/health',
        '/api/v1/health/ready',
        '/api/v1/institute',
        '/api/v1/me',
        '/api/v1/applications',
        '/api/v1/applications/{id}',
        '/api/v1/applications/{id}/approve',
        '/api/v1/applications/{id}/reject',
        '/api/v1/applications/{id}/reopen',
        '/api/v1/applications/documents/upload-url',
        '/api/v1/applications/documents/{id}/complete',
        '/api/v1/public/{slug}/application-form',
        '/api/v1/public/{slug}/applications',
        '/api/v1/public/{slug}/documents/upload-url',
        '/api/v1/public/{slug}/documents/{id}/complete',
        '/api/v1/roles',
        '/api/v1/staff',
        '/api/v1/staff/{id}',
        '/api/v1/staff/{id}/branches',
        '/api/v1/staff/{id}/role',
        '/api/v1/staff/invitations',
        '/api/v1/staff/invitations/{id}',
        '/api/v1/staff/invitations/{id}/send-again',
        '/api/v1/invitations/{token}/accept',
        '/api/v1/signup',
        '/api/v1/signup/code',
        '/api/v1/samples',
        '/api/v1/samples/{id}',
      ].sort(),
    );
  });

  it('describes a success shape and the error shape for every endpoint', () => {
    for (const [path, item] of Object.entries(document.paths)) {
      for (const [method, operation] of Object.entries(item)) {
        const { responses } = operation as { responses: Record<string, { content?: object }> };
        const success = Object.keys(responses).find((status) => status.startsWith('2'));
        const where = `${method} ${path}`;
        expect(responses[success ?? '']?.content, where).toBeDefined();
        expect(responses['default']?.content, where).toHaveProperty('application/problem+json');
      }
    }
    expect(document.components?.schemas?.['Problem']).toMatchObject({
      required: ['type', 'title', 'status', 'detail', 'code', 'requestId'],
    });
  });

  it('takes request shapes from the same schemas that validate them', () => {
    const create = document.paths['/api/v1/samples/{id}']?.post;
    expect(JSON.stringify(create?.requestBody)).toContain('"minLength":1');
    expect(create?.parameters).toEqual([
      expect.objectContaining({ name: 'id', in: 'path', required: true }),
    ]);
    const list = document.paths['/api/v1/samples']?.get;
    expect(list?.parameters?.map((item) => 'name' in item && item.name).sort()).toEqual([
      'cursor',
      'limit',
    ]);
  });

  it('lets answers gain fields later, but not requests', () => {
    const create = document.paths['/api/v1/signup']?.post;
    expect(JSON.stringify(create?.requestBody)).toContain('"additionalProperties":false');
    for (const item of Object.values(document.paths)) {
      for (const operation of Object.values(item)) {
        const { responses } = operation as { responses: object };
        expect(JSON.stringify(responses)).not.toContain('"additionalProperties":false');
      }
    }
  });

  it('describes how a user is recognised', () => {
    expect(document.components?.securitySchemes).toEqual({
      cookie: { type: 'apiKey', in: 'cookie', name: '__Host-access' },
    });
  });

  it('shows the page and its JSON outside production', async () => {
    const server = request(app.getHttpServer());
    expect((await server.get('/api/v1/docs')).status).toBe(200);
    const json = await request(app.getHttpServer()).get('/api/v1/docs-json');
    expect(json.body).toHaveProperty(['paths', '/api/v1/health']);
    const yaml = await request(app.getHttpServer()).get('/api/v1/docs-yaml');
    expect(yaml.text).toContain('/api/v1/health:');
  });

  it('shows nothing in production', async () => {
    const production = await createApp('production');
    for (const path of ['/api/v1/docs', '/api/v1/docs-json', '/api/v1/docs-yaml']) {
      expect((await request(production.getHttpServer()).get(path)).status, path).toBe(404);
    }
    await production.close();
  });
});
