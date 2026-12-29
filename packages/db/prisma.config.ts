import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'prisma/config';

const envFile = path.join(import.meta.dirname, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Migrations connect straight to PostgreSQL as ims_migrator, never through PgBouncer.
    // "prisma generate" needs no database, so an empty value is allowed here.
    url: process.env['MIGRATION_DATABASE_URL'] ?? '',
  },
});
