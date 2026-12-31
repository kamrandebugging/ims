import { Controller, Get, Inject, type INestApplication, Logger, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LogContext, ServerModule, setUpServer } from '@ims/server';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';

const queueUrl = process.env['QUEUE_REDIS_URL'];
if (!queueUrl) throw new Error('Start the local services first: pnpm services:up');

const name = `test-${randomUUID()}`;
const connection = new Redis(queueUrl, { maxRetriesPerRequest: null });
const queue = new Queue<{ requestId: string | undefined }>(name, { connection });
const events = new QueueEvents(name, { connection: connection.duplicate() });
const lines: string[] = [];

@Controller('send')
class SendController {
  private readonly logger = new Logger(SendController.name);

  constructor(@Inject(LogContext) private readonly context: LogContext) {}

  @Get()
  async send() {
    this.logger.log('Request accepted');
    const job = await queue.add('send', { requestId: this.context.requestId() });
    return { jobId: job.id };
  }
}

@Module({
  imports: [
    ServerModule.register({
      service: 'api',
      destination: { write: (line: string) => void lines.push(line) },
    }),
  ],
  controllers: [SendController],
})
class TestModule {}

let app: INestApplication<Server>;
let worker: Worker<{ requestId: string | undefined }>;

beforeAll(async () => {
  const module = await Test.createTestingModule({ imports: [TestModule] }).compile();
  app = module.createNestApplication<INestApplication<Server>>();
  setUpServer(app);
  await app.init();

  const context = app.get(LogContext);
  const logger = new Logger('Job');
  worker = new Worker(
    name,
    (job) =>
      context.run({ requestId: job.data.requestId, jobId: job.id }, async () => {
        await Promise.resolve();
        logger.log('Job handled');
      }),
    { connection: connection.duplicate() },
  );
  await events.waitUntilReady();
});

afterAll(async () => {
  await worker.close();
  await events.close();
  await queue.obliterate({ force: true });
  await queue.close();
  await app.close();
  connection.disconnect();
});

it('follows one request from the API to the background job by its number', async () => {
  const response = await request(app.getHttpServer()).get('/send');
  const { jobId } = response.body as { jobId: string };
  const job = await queue.getJob(jobId);
  await job?.waitUntilFinished(events, 10_000);

  const id = response.headers['x-request-id'];
  const followed = lines
    .map((line) => JSON.parse(line) as { requestId?: string; msg: string })
    .filter((line) => line.requestId === id)
    .map((line) => line.msg);
  expect(followed).toEqual(expect.arrayContaining(['Request accepted', 'Job handled']));
});
