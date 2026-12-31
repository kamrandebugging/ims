import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

/** Always inside a transaction: PgBouncer gives the connection to someone else after it. */
const run = (...statements: string[]) =>
  db.$transaction(async (tx) => {
    // Set, so that a refusal comes from the rights and not from a missing institute.
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${randomUUID()}, true)`;
    for (const statement of statements) await tx.$executeRawUnsafe(statement);
  });

describe('the application database user', () => {
  it('is an ordinary user that owns nothing', async () => {
    const rows = await db.$queryRaw`
      SELECT current_user::text AS name, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb,
             (SELECT count(*)::int FROM pg_class WHERE relowner = r.oid) AS owned
      FROM pg_roles r WHERE rolname = current_user`;
    expect(rows).toEqual([
      {
        name: 'ims_app',
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
        rolcreatedb: false,
        owned: 0,
      },
    ]);
  });

  it.each([
    ['disable a policy', 'ALTER TABLE branches DISABLE ROW LEVEL SECURITY', /must be owner/],
    ['remove a policy', 'DROP POLICY tenant_only ON branches', /must be owner/],
    ['add a policy', 'CREATE POLICY everything ON branches USING (true)', /must be owner/],
    ['change a table', 'ALTER TABLE branches ADD COLUMN extra text', /must be owner/],
    ['create a table', 'CREATE TABLE extra (id int)', /permission denied/],
    ['create a temporary table', 'CREATE TEMP TABLE extra (id int)', /permission denied/],
    ['empty a table', 'TRUNCATE branches', /permission denied/],
    ['become the migration user', 'SET LOCAL ROLE ims_migrator', /permission denied/],
    ['read the migration history', 'SELECT 1 FROM _prisma_migrations', /permission denied/],
    ['remove an account', 'DELETE FROM users', /permission denied/],
    ['remove an institute', 'DELETE FROM tenants', /permission denied/],
  ])('cannot %s', async (_, statement, message) => {
    await expect(run(statement)).rejects.toThrow(message);
  });

  it('cannot read past a policy by switching Row-Level Security off', async () => {
    await expect(run('SET LOCAL row_security = off', 'SELECT 1 FROM branches')).rejects.toThrow(
      /row-level security/,
    );
  });
});
