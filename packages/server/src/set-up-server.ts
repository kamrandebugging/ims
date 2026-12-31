import type { INestApplication } from '@nestjs/common';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { Logger as PinoLogger } from 'pino';
import { requestId } from './http/request-id.js';
import { httpLogger } from './logging/http-logger.js';
import { ROOT_LOGGER } from './server.module.js';

/** Settings shared by every process of the backend, and by its tests. */
export function setUpServer(app: INestApplication): void {
  // NestJS's own Logger now writes through the same JSON logger.
  app.useLogger(app.get(Logger));
  // First, so that every answer and log line has a request number.
  app.use(requestId);
  // Security headers for browsers.
  app.use(helmet());
  app.use(httpLogger(app.get<PinoLogger>(ROOT_LOGGER)));
  app.enableShutdownHooks();
}
