import type { INestApplication } from '@nestjs/common';
import { setUpServer } from '@ims/server';

/** Settings shared by the running app and its tests. */
export function configureApp<T extends INestApplication>(app: T): T {
  app.setGlobalPrefix('api/v1');
  setUpServer(app);
  return app;
}
