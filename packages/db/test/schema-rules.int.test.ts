import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import { findIsolationProblems } from './support/isolation-check.js';

const url = process.env['DATABASE_URL'];
const migrationUrl = process.env['MIGRATION_DATABASE_URL'] ?? '';
if (!url || !migrationUrl) throw new Error('Start the local services first: pnpm services:up');

// These read the database catalogue, so they also cover tables added later.
let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

it('makes every id with uuidv7()', async () => {
  const wrong = await db.$queryRaw<{ name: string }[]>`
    SELECT table_name::text AS name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'id' AND data_type = 'uuid'
      AND column_default IS DISTINCT FROM 'uuidv7()'`;
  expect(wrong).toEqual([]);
});

it('includes tenant_id in every reference between two institute tables', async () => {
  const wrong = await db.$queryRaw<{ name: string }[]>`
    WITH institute AS (
      SELECT attrelid AS id, attnum AS column_number FROM pg_attribute
      WHERE attname = 'tenant_id' AND NOT attisdropped
    )
    SELECT c.conname::text AS name
    FROM pg_constraint c
    JOIN institute own ON own.id = c.conrelid
    JOIN institute other ON other.id = c.confrelid
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
      AND NOT (own.column_number = ANY (c.conkey) AND other.column_number = ANY (c.confkey))`;
  expect(wrong).toEqual([]);
});

it('keeps institutes apart on every table', async () => {
  expect(await db.$transaction(findIsolationProblems)).toEqual([]);
});

it('names a table that was added without protection', async () => {
  // Only the migration user may create tables. Nothing is kept.
  const migrator = createPrismaClient(migrationUrl);
  const rollback = new Error('rollback');
  let problems: string[] = [];
  try {
    await migrator.$transaction(async (tx) => {
      await tx.$executeRaw`CREATE TABLE no_policy (tenant_id uuid)`;
      await tx.$executeRaw`CREATE TABLE forgotten (id int)`;
      await tx.$executeRaw`CREATE TABLE open_policy (tenant_id uuid)`;
      await tx.$executeRaw`ALTER TABLE open_policy ENABLE ROW LEVEL SECURITY`;
      await tx.$executeRaw`ALTER TABLE open_policy FORCE ROW LEVEL SECURITY`;
      await tx.$executeRaw`CREATE POLICY everything ON open_policy TO ims_app USING (true)`;
      problems = await findIsolationProblems(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    await migrator.$disconnect();
  }

  expect(problems).toEqual([
    'forgotten: has no tenant_id and is not listed as shared',
    'no_policy: Row-Level Security is not enabled',
    'no_policy: Row-Level Security is not forced',
    'no_policy: has no policy for the application user',
    'open_policy: has a policy that lets the application past the institute rule',
  ]);
});
