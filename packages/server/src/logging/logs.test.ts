import {
  Body,
  Controller,
  Get,
  Inject,
  type INestApplication,
  Logger,
  Module,
  Post,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ServerModule } from '../server.module.js';
import { setUpServer } from '../set-up-server.js';
import { LogContext } from './log-context.js';

@Controller('things')
class ThingsController {
  private readonly logger = new Logger(ThingsController.name);

  constructor(@Inject(LogContext) private readonly context: LogContext) {}

  @Post()
  create(@Body({ schema: z.looseObject({ phone: z.string() }) }) body: { phone: string }) {
    this.logger.log(`Saving for ${body.phone}`);
    this.logger.log({ body, msg: 'The body' });
    this.logger.warn(JSON.stringify(body));
    return { requestId: this.context.requestId() };
  }

  @Get('crash')
  crash(): never {
    throw new Error('No answer from +92 300 1234567 at redis://default:hunter2@queue:6379');
  }

  @Get('health')
  health() {
    return 'ok';
  }
}

const lines: string[] = [];

@Module({
  imports: [
    ServerModule.register({
      service: 'api',
      destination: { write: (line: string) => void lines.push(line) },
    }),
  ],
  controllers: [ThingsController],
})
class TestModule {}

type Line = Record<string, unknown> & {
  requestId?: string;
  msg?: string;
  req?: { url: string };
  res?: { statusCode: number };
};

describe('logs', () => {
  let app: INestApplication<Server>;
  let context: LogContext;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
    app = module.createNestApplication<INestApplication<Server>>();
    setUpServer(app);
    await app.init();
    context = app.get(LogContext);
  });

  afterAll(() => app.close());

  beforeEach(() => {
    lines.length = 0;
  });

  const written = () => lines.map((line) => JSON.parse(line) as Line);

  /** The lines of one request, once its last line has been written. */
  async function linesOf(response: request.Response) {
    const id = response.headers['x-request-id'];
    await expect.poll(() => written().some((line) => line.res && line.requestId === id)).toBe(true);
    return written().filter((line) => line.requestId === id);
  }

  const body = { phone: '03001234567', password: 'hunter2', code: '482913' };

  it('writes no full phone number and no secret', async () => {
    const response = await request(app.getHttpServer())
      .post('/things?token=abc123&search=0300-1234567')
      .set('authorization', 'Bearer abcdef123456')
      .set('cookie', 'session=top-secret-cookie')
      .send(body);
    await linesOf(response);

    const all = lines.join('');
    expect(all).not.toMatch(/1234567|hunter2|482913|abc123|abcdef123456|top-secret-cookie/);
    expect(all).toContain('[phone ***567]');
  });

  it('puts the request number on every line of the request', async () => {
    const response = await request(app.getHttpServer()).post('/things').send(body);
    const id = response.headers['x-request-id'];

    expect(response.body).toEqual({ requestId: id });
    const entries = await linesOf(response);
    expect(entries.map((line) => line.msg)).toEqual(
      expect.arrayContaining(['Saving for [phone ***567]', 'The body', 'request completed']),
    );
    expect(entries).toHaveLength(written().length);
    expect(entries.at(-1)).toMatchObject({
      service: 'api',
      req: { method: 'POST', url: '/things' },
      res: { statusCode: 201 },
    });
  });

  it('logs why a request crashed, with the number masked', async () => {
    const response = await request(app.getHttpServer()).get('/things/crash');
    const entries = await linesOf(response);

    expect(JSON.stringify(entries)).toContain('No answer from [phone ***567]');
    expect(lines.join('')).not.toMatch(/1234567|hunter2/);
  });

  it('logs a request whose body cannot be read', async () => {
    const response = await request(app.getHttpServer())
      .post('/things')
      .set('content-type', 'application/json')
      .send('{"phone":"03001234567",');
    const entries = await linesOf(response);

    expect(entries.at(-1)?.res).toEqual({ statusCode: 400 });
    expect(lines.join('')).not.toContain('1234567');
  });

  it('does not log health checks', async () => {
    await request(app.getHttpServer()).get('/things/health');
    const response = await request(app.getHttpServer()).post('/things').send(body);
    await linesOf(response);
    expect(lines.join('')).not.toContain('/things/health');
  });

  it('keeps the request number inside a background job', async () => {
    const jobLogger = new Logger('Job');
    const id = '6f1c2b34-1d2e-4f5a-9b8c-7d6e5f4a3b2c';

    expect(context.requestId()).toBeUndefined();
    await context.run({ requestId: id, tenantId: 'tenant-1', jobId: '7' }, async () => {
      await Promise.resolve();
      expect(context.requestId()).toBe(id);
      jobLogger.log('Job ran for 03001234567');
    });

    expect(written()).toContainEqual(
      expect.objectContaining({
        requestId: id,
        tenantId: 'tenant-1',
        jobId: '7',
        msg: 'Job ran for [phone ***567]',
      }),
    );
  });
});
