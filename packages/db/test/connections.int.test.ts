import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';

const appUrl = process.env['DATABASE_URL'];
const migrationUrl = process.env['MIGRATION_DATABASE_URL'];
if (!appUrl || !migrationUrl) throw new Error('Start the local services first: pnpm services:up');

describe('application connection through PgBouncer', () => {
  let db: PrismaClient;
  beforeAll(() => void (db = createPrismaClient(appUrl)));
  afterAll(() => db.$disconnect());

  it('uses a user that cannot bypass Row-Level Security', async () => {
    const rows = await db.$queryRaw<object[]>`
      SELECT rolname::text AS name, rolsuper AS super, rolbypassrls AS bypass,
             rolcreaterole AS "createRole"
      FROM pg_roles WHERE rolname = current_user`;
    expect(rows).toEqual([{ name: 'ims_app', super: false, bypass: false, createRole: false }]);
  });

  it('cannot create tables', async () => {
    await expect(db.$executeRaw`CREATE TABLE not_allowed (id int)`).rejects.toThrow(
      /permission denied/,
    );
  });

  it('drops a transaction setting when the transaction ends', async () => {
    const inside = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', 'one', true)`;
      return tx.$queryRaw<{ value: string }[]>`
        SELECT current_setting('app.tenant_id', true) AS value`;
    });
    expect(inside[0]?.value).toBe('one');

    const after = await Promise.all(
      Array.from(
        { length: 30 },
        () => db.$queryRaw<{ value: string | null }[]>`
          SELECT current_setting('app.tenant_id', true) AS value`,
      ),
    );
    expect(after.every((rows) => !rows[0]?.value)).toBe(true);
  });
});

describe('direct connection for migrations', () => {
  it('uses the schema owner, which is not a superuser', async () => {
    const db = createPrismaClient(migrationUrl);
    try {
      const rows = await db.$queryRaw<object[]>`
        SELECT current_user::text AS name,
               (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS super,
               (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'public') AS owner`;
      expect(rows).toEqual([{ name: 'ims_migrator', super: false, owner: 'ims_migrator' }]);
    } finally {
      await db.$disconnect();
    }
  });
});
