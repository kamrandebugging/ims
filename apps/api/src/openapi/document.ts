import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { problemSchema } from '@ims/contracts';
import { z } from 'zod';
import { ACCESS_COOKIE } from '../auth/cookies.js';

/** The documentation page. Its JSON is at the same address with "-json" added. */
export const DOCS_PATH = 'api/v1/docs';

const METHODS = ['get', 'put', 'post', 'patch', 'delete'] as const;

/** An answer may gain fields later, so the document must not promise that it never does. */
function allowNewFields(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  const schema = value as Record<string, unknown>;
  if (schema['additionalProperties'] === false) delete schema['additionalProperties'];
  Object.values(schema).forEach(allowNewFields);
}

/**
 * Describes the API from the code: routes from the controllers, requests from the schemas
 * on their decorators, and one error shape for every endpoint.
 */
export function buildDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('IMS API')
    .setDescription(
      'Institute Management System. Errors follow RFC 9457. Every POST, PUT, PATCH and ' +
        'DELETE needs the header "x-ims-client".',
    )
    .setVersion('1')
    .addCookieAuth(ACCESS_COOKIE)
    .build();
  const document = SwaggerModule.createDocument(app, config);

  const problem = z.toJSONSchema(problemSchema, { target: 'openapi-3.0' });
  document.components = {
    ...document.components,
    schemas: { ...document.components?.schemas, Problem: problem as object },
  };
  allowNewFields(problem);
  for (const path of Object.values(document.paths)) {
    for (const method of METHODS) {
      const operation = path[method];
      if (!operation) continue;
      allowNewFields(operation.responses);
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
