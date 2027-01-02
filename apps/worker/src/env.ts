import { existsSync } from 'node:fs';
import { isUsableSecret } from '@ims/server';
import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3002),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    QUEUE_REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    /** Encrypts the gateway keys of the institutes. The same value in the API and the worker. */
    PAYMENT_SECRET: z.string(),
    /** Reads the content of queued messages. The same value as in the API. */
    MESSAGE_SECRET: z.string(),
    /** Unset: queued messages wait. "mock" sends nothing and never runs in production. */
    MESSAGE_PROVIDER: z.enum(['mock']).optional(),
    /** The private bucket for files. The same values as in the API. */
    R2_ENDPOINT: z.url({ protocol: /^https?$/ }),
    R2_BUCKET: z.string().min(3),
    R2_ACCESS_KEY_ID: z.string().min(1),
    R2_SECRET_ACCESS_KEY: z.string(),
    /** Makes the PDFs. Unset: the Chrome that is installed on this computer. */
    CHROME_PATH: z.string().min(1).optional(),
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
    for (const name of ['MESSAGE_SECRET', 'PAYMENT_SECRET', 'R2_SECRET_ACCESS_KEY'] as const) {
      if (isUsableSecret(env[name], env.NODE_ENV)) continue;
      context.addIssue({
        code: 'custom',
        path: [name],
        message: 'Use a random value of at least 32 characters, not the example one.',
      });
    }
    if (env.NODE_ENV === 'production' && !env.R2_ENDPOINT.startsWith('https:')) {
      context.addIssue({ code: 'custom', path: ['R2_ENDPOINT'], message: 'Use https.' });
    }
    if (env.MESSAGE_PROVIDER === 'mock' && env.NODE_ENV === 'production') {
      context.addIssue({
        code: 'custom',
        path: ['MESSAGE_PROVIDER'],
        message: 'The mock provider is not allowed in production.',
      });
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
