import { existsSync } from 'node:fs';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  QUEUE_REDIS_URL: z.url({ protocol: /^rediss?$/ }),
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
