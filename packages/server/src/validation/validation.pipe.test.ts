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
import { listQuerySchema, problemSchema } from '@ims/contracts';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ServerModule } from '../server.module.js';
import { setUpServer } from '../set-up-server.js';

const studentSchema = z.object({
  name: z.string().min(1),
  guardian: z.object({ phone: z.string() }),
  marks: z.array(z.object({ score: z.number() })).optional(),
});

const strictSchema = z.strictObject({ name: z.string() });

@Controller('students')
class StudentsController {
  @Post()
  create(@Body({ schema: studentSchema }) body: z.infer<typeof studentSchema>) {
    return body;
  }

  @Post('strict')
  strict(@Body({ schema: strictSchema }) body: z.infer<typeof strictSchema>) {
    return body;
  }

  @Get()
  list(@Query({ schema: listQuerySchema }) query: z.infer<typeof listQuerySchema>) {
    return query;
  }

  @Get(':id')
  one(@Param('id', { schema: z.uuid() }) id: string) {
    return { id };
  }

  @Post('forgotten')
  forgotten(@Body() body: unknown) {
    return body;
  }
}

@Module({
  imports: [ServerModule.register({ service: 'api', level: 'silent' })],
  controllers: [StudentsController],
})
class TestModule {}

describe('validation', () => {
  let app: INestApplication<Server>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = module.createNestApplication<INestApplication<Server>>();
    setUpServer(app);
    await app.init();
  });

  afterAll(() => app.close());

  const server = () => request(app.getHttpServer());

  function fieldsOf(response: request.Response) {
    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toContain('application/problem+json');
    const problem = problemSchema.parse(JSON.parse(response.text));
    expect(problem.code).toBe('INVALID_INPUT');
    return problem.errors?.map(({ field, code }) => ({ field, code }));
  }

  const student = { name: 'Ali', guardian: { phone: '0300' } };

  it('accepts valid input', async () => {
    const response = await server().post('/students').send(student);
    expect(response.status).toBe(201);
    expect(response.body).toEqual(student);
  });

  it('names every wrong field', async () => {
    const response = await server()
      .post('/students')
      .send({ name: '', guardian: {}, marks: [{ score: 'ten' }] });
    expect(fieldsOf(response)).toEqual([
      { field: 'name', code: 'too_small' },
      { field: 'guardian.phone', code: 'invalid_type' },
      { field: 'marks.0.score', code: 'invalid_type' },
    ]);
  });

  it('refuses unknown fields at any depth', async () => {
    const response = await server()
      .post('/students')
      .send({
        ...student,
        tenantId: 'another',
        guardian: { phone: '0300', role: 'owner' },
        marks: [{ score: 1, extra: true }],
        constructor: 'x',
      });
    expect(
      fieldsOf(response)
        ?.map((error) => error.field)
        .sort(),
    ).toEqual(['constructor', 'guardian.role', 'marks.0.extra', 'tenantId']);
  });

  it('names the unknown fields of a strict schema', async () => {
    const response = await server().post('/students/strict').send({ name: 'Ali', a: 1, b: 2 });
    expect(fieldsOf(response)).toEqual([
      { field: 'a', code: 'unrecognized_keys' },
      { field: 'b', code: 'unrecognized_keys' },
    ]);
  });

  it('answers for a missing body', async () => {
    expect(fieldsOf(await server().post('/students'))).toEqual([
      { field: 'body', code: 'invalid_type' },
    ]);
  });

  it('checks and converts the query', async () => {
    expect((await server().get('/students?limit=50')).body).toEqual({ limit: 50 });
    expect((await server().get('/students')).body).toEqual({ limit: 25 });
    expect(fieldsOf(await server().get('/students?limit=1000'))).toEqual([
      { field: 'limit', code: 'too_big' },
    ]);
    expect(fieldsOf(await server().get('/students?tenantId=1'))).toEqual([
      { field: 'tenantId', code: 'unrecognized_keys' },
    ]);
  });

  it('checks a route parameter', async () => {
    expect(fieldsOf(await server().get('/students/12'))).toEqual([
      { field: 'id', code: 'invalid_format' },
    ]);
  });

  it('refuses an endpoint that declares no schema', async () => {
    const response = await server().post('/students/forgotten').send(student);
    expect(response.status).toBe(500);
    expect(response.text).not.toContain('schema');
  });
});
