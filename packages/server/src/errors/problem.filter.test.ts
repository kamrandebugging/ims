import {
  Body,
  Controller,
  Get,
  type INestApplication,
  Module,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { problemSchema } from '@ims/contracts';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ServerModule } from '../server.module.js';
import { setUpServer } from '../set-up-server.js';
import { AppError, type ErrorStatus } from './app-error.js';

const SECRET = 'SELECT * FROM users at C:\\app\\db.js postgres:5432';

@Controller('fail')
class FailingController {
  @Get('app/:status')
  app(@Param('status', { schema: z.string() }) status: string): never {
    throw new AppError({
      status: Number(status) as ErrorStatus,
      code: 'INVOICE_ALREADY_PAID',
      title: 'Invoice already paid',
      detail: 'Invoice INV-2041 is already paid.',
    });
  }

  @Get('nest')
  nest(): never {
    throw new NotFoundException(SECRET);
  }

  @Get('crash')
  crash(): never {
    throw new Error(SECRET);
  }

  @Get('text')
  text(): never {
    // Code that throws something other than an Error must be covered too.
    const value: unknown = SECRET;
    throw value as Error;
  }

  @Post('echo')
  echo(@Body({ schema: z.looseObject({}) }) body: unknown) {
    return body;
  }
}

@Module({
  imports: [ServerModule.register({ service: 'api', level: 'silent' })],
  controllers: [FailingController],
})
class TestModule {}

describe('the error format', () => {
  let app: INestApplication<Server>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = module.createNestApplication<INestApplication<Server>>({ logger: false });
    setUpServer(app);
    await app.init();
  });

  afterAll(() => app.close());

  const get = (path: string) => request(app.getHttpServer()).get(path);

  /** Checks the parts that every failing answer must have. */
  function problemOf(response: request.Response) {
    expect(response.headers['content-type']).toContain('application/problem+json');
    const problem = problemSchema.strict().parse(JSON.parse(response.text));
    expect(problem.status).toBe(response.status);
    expect(problem.requestId).toBe(response.headers['x-request-id']);
    expect(problem.requestId).not.toBe('');
    expect(response.text).not.toMatch(/SELECT|db\.js|5432|at .*\(|stack/);
    return problem;
  }

  it.each([400, 401, 403, 404, 409, 422, 429])(
    'answers status %i with its words',
    async (status) => {
      const problem = problemOf(await get(`/fail/app/${status}`));
      expect(problem).toMatchObject({
        status,
        code: 'INVOICE_ALREADY_PAID',
        type: 'urn:ims:problem:invoice-already-paid',
        detail: 'Invoice INV-2041 is already paid.',
      });
    },
  );

  it('never sends the message of a NestJS error', async () => {
    expect(problemOf(await get('/fail/nest'))).toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it.each(['crash', 'text'])('hides everything about an unexpected error (%s)', async (path) => {
    const problem = problemOf(await get(`/fail/${path}`));
    expect(problem).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
  });

  it('uses the format for an address that does not exist', async () => {
    expect(problemOf(await get('/nothing'))).toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('uses the format for broken JSON', async () => {
    const response = await request(app.getHttpServer())
      .post('/fail/echo')
      .set('content-type', 'application/json')
      .send('{"phone":');
    expect(problemOf(response)).toMatchObject({ status: 400, code: 'INVALID_INPUT' });
  });

  it('uses the format for a request that is too large', async () => {
    const response = await request(app.getHttpServer())
      .post('/fail/echo')
      .send({ text: 'x'.repeat(200_000) });
    expect(problemOf(response)).toMatchObject({ status: 413, code: 'TOO_LARGE' });
  });

  it('keeps a request number that is a UUID and replaces any other', async () => {
    const id = '6f1c2b34-1d2e-4f5a-9b8c-7d6e5f4a3b2c';
    expect((await get('/nothing').set('x-request-id', id)).headers['x-request-id']).toBe(id);
    const other = await get('/nothing').set('x-request-id', '03001234567');
    expect(other.headers['x-request-id']).not.toBe('03001234567');
  });
});
