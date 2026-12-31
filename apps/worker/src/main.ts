import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './configure-app.js';
import { loadEnvFile, readEnv } from './env.js';

loadEnvFile();
const env = readEnv();
// The worker has no public endpoints. This port only answers health checks.
const app = configureApp(await NestFactory.create(AppModule.register(env), { bufferLogs: true }));
await app.listen(env.PORT);
new Logger('Main').log(`Worker ready on http://localhost:${env.PORT}/health`);
