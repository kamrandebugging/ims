# Database changes

The design is in the database design document (see `artifacts.md`). These rules apply to every change.

## Migrations

- Change `packages/db/prisma/schema.prisma`, then run `pnpm --filter @ims/db db:migrate`. Commit the migration with the schema.
- Write in SQL, inside the migration, whatever the schema file cannot express: check constraints, partial indexes, Row-Level Security and grants.
- Never change or delete a migration that is in `main`. Add a new one.
- Never change the database by hand.
- `pnpm db:check` runs the migrations on an empty database and on the version in `main`, and compares the result with the schema.

### Add, backfill, then remove

The new database must keep working with the code that is already running. So a change that replaces something takes three releases:

1. **Add** the new column or table. It is optional or has a default. The code writes both.
2. **Backfill** the old rows, and change the code to read the new place.
3. **Remove** the old column or table, in a later release than the one that stopped using it.

Never rename a column or table in one step, and never add a required column without a default to a table that has rows.

## Every new table

- IDs are `uuidv7()`. Times are `timestamptz`. Money is `bigint` in paisa.
- An institute's table has `tenant_id`, with Row-Level Security enabled and forced, a policy and an isolation test, in the migration that creates the table.
- A reference between two institute tables covers both `tenant_id` and `id`, so a row can never point to another institute's record. The referred table needs a unique key on (`tenant_id`, `id`).
- Common indexes start with `tenant_id`.
