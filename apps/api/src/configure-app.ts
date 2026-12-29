import type { INestApplication } from '@nestjs/common';
import { requestId } from '@ims/server';

/** Settings shared by the running app and its tests. */
export function configureApp<T extends INestApplication>(app: T): T {
  app.setGlobalPrefix('api/v1');
  // First, so that every answer and log line has a request number.
  app.use(requestId);
  app.enableShutdownHooks();
  return app;
}
