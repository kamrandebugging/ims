import type { INestApplication } from '@nestjs/common';

/** Settings shared by the running app and its tests. */
export function configureApp<T extends INestApplication>(app: T): T {
  app.enableShutdownHooks();
  return app;
}
