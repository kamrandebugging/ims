import { existsSync } from 'node:fs';
import { isUsableSecret } from '@ims/server';
import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    /** redis-cache: attempt counters. */
    CACHE_REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    /** Signs login tickets and protects authenticator keys and codes. Only the API has it. */
    AUTH_SECRET: z.string(),
    /** Encrypts the content of messages on their way to the worker. */
    MESSAGE_SECRET: z.string(),
    /** Encrypts the gateway keys of the institutes. The worker needs the same value. */
    PAYMENT_SECRET: z.string(),
    /** Cloudflare R2, through its S3 API. On a developer's computer: the storage service. */
    R2_ENDPOINT: z.url({ protocol: /^https?$/ }),
    R2_BUCKET: z.string().min(3),
    R2_ACCESS_KEY_ID: z.string().min(1),
    R2_SECRET_ACCESS_KEY: z.string(),
    /** The address of the web app, for links in messages. */
    WEB_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
    /**
     * The mock payment gateway, at /api/v1/mock-gateway of the API. Unset: it does not exist.
     * The same value in the API and the worker. Never in production.
     */
    MOCK_GATEWAY_URL: z
      .url({ protocol: /^https?$/ })
      .transform((url) => url.replace(/\/$/, ''))
      .optional(),
  })
  .superRefine((env, context) => {
    for (const name of [
      'AUTH_SECRET',
      'MESSAGE_SECRET',
      'PAYMENT_SECRET',
      'R2_SECRET_ACCESS_KEY',
    ] as const) {
      if (!isUsableSecret(env[name], env.NODE_ENV)) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: 'Use a random value of at least 32 characters, not the example one.',
        });
      }
    }
    if (env.NODE_ENV === 'production' && !env.R2_ENDPOINT.startsWith('https:')) {
      context.addIssue({ code: 'custom', path: ['R2_ENDPOINT'], message: 'Use https.' });
    }
    if (env.MOCK_GATEWAY_URL && env.NODE_ENV === 'production') {
      context.addIssue({
        code: 'custom',
        path: ['MOCK_GATEWAY_URL'],
        message: 'The mock payment gateway is not allowed in production.',
      });
    }
  });

export type Env = z.infer<typeof schema>;

/** Injection token for the checked settings. */
export const ENV = Symbol('ENV');

/** Reads the settings once at start-up. A missing or wrong value stops the app. */
export function readEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    // Name the settings only. Their values may be secret.
    const names = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Wrong or missing settings:\n${names.join('\n')}`);
  }
  return result.data;
}

/** Loads the local .env file. Real environment variables always win. */
export function loadEnvFile(path = '.env'): void {
  if (existsSync(path)) process.loadEnvFile(path);
}
