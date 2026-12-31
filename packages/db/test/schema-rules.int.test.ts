import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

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

it('protects every table that has a tenant_id', async () => {
  const tables = await db.$queryRaw<{ name: string; protected: boolean }[]>`
    SELECT c.relname::text AS name,
           c.relrowsecurity AND c.relforcerowsecurity
             AND EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = c.oid) AS protected
    FROM pg_class c
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
    ORDER BY c.relname`;
  expect(tables.map((table) => table.name)).toEqual(
    expect.arrayContaining(['branches', 'membership_branches', 'memberships', 'outbox_events']),
  );
  expect(tables.filter((table) => !table.protected)).toEqual([]);
});
