import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { problemSchema } from '@ims/contracts';
import { z } from 'zod';

/** The documentation page. Its JSON is at the same address with "-json" added. */
export const DOCS_PATH = 'api/v1/docs';

/** The session cookie that login will set. See the login design. */
export const SESSION_COOKIE = '__Host-access';

const METHODS = ['get', 'put', 'post', 'patch', 'delete'] as const;

/**
 * Describes the API from the code: routes from the controllers, requests from the schemas
 * on their decorators, and one error shape for every endpoint.
 */
export function buildDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('IMS API')
    .setDescription('Institute Management System. Errors follow RFC 9457.')
    .setVersion('1')
    .addCookieAuth(SESSION_COOKIE)
    .build();
  const document = SwaggerModule.createDocument(app, config);

  const problem = z.toJSONSchema(problemSchema, { target: 'openapi-3.0' });
  document.components = {
    ...document.components,
    schemas: { ...document.components?.schemas, Problem: problem as object },
  };
  for (const path of Object.values(document.paths)) {
    for (const method of METHODS) {
      const operation = path[method];
      if (!operation) continue;
      operation.responses['default'] = {
        description: 'Any error',
        content: {
          'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } },
        },
      };
    }
  }
  return document;
}

/** Shows the documentation page. It is never shown in production. */
export function serveDocs(app: INestApplication, environment: string): void {
  if (environment === 'production') return;
  SwaggerModule.setup(DOCS_PATH, app, () => buildDocument(app));
}
