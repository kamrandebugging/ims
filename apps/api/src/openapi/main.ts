/** Writes the OpenAPI document to a file: node dist/openapi/main.js <file> */
import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { configureApp } from '../configure-app.js';
import { readEnv } from '../env.js';
import { buildDocument } from './document.js';

const file = process.argv[2];
if (!file) throw new Error('Give the file to write');

// Nothing connects while the document is built, so no service has to run.
const env = readEnv({
  NODE_ENV: 'production',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgresql://openapi:unused@127.0.0.1:1/openapi',
  CACHE_REDIS_URL: 'redis://127.0.0.1:1',
  AUTH_SECRET: 'openapi-document-only-no-real-value-00000',
  MESSAGE_SECRET: 'openapi-document-only-no-real-value-00000',
  PAYMENT_SECRET: 'openapi-document-only-no-real-value-00000',
  R2_ENDPOINT: 'https://storage.invalid',
  R2_BUCKET: 'unused',
  R2_ACCESS_KEY_ID: 'unused',
  R2_SECRET_ACCESS_KEY: 'openapi-document-only-no-real-value-00000',
});
const app = configureApp(await NestFactory.create(AppModule.register(env), { logger: false }));
await app.init();
writeFileSync(file, `${JSON.stringify(buildDocument(app), null, 2)}\n`);
await app.close();
