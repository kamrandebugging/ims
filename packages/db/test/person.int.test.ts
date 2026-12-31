import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/index.js';
import { findOwnMemberships } from '../src/person.js';
import { actAs, createInstitute, createUser } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Set DATABASE_URL. See README.md.');

describe('login lookup of one person', () => {
  let db: PrismaClient;
  let person: string;
  let other: string;
  const institutes: string[] = [];

  beforeAll(async () => {
    db = createPrismaClient(url);
    await db.$transaction(async (tx) => {
      person = (await createUser(tx)).id;
      other = (await createUser(tx)).id;
    });
    for (const [role, userId] of [
      ['teacher', person],
      ['owner', person],
      ['admin', other],
    ] as const) {
      const tenantId = randomUUID();
      institutes.push(tenantId);
      await db.$transaction(async (tx) => {
        await actAs(tx, tenantId);
        await createInstitute(tx, tenantId);
        await tx.membership.create({ data: { tenantId, userId, role, status: 'active' } });
      });
    }
  });

  afterAll(() => db.$disconnect());

  it('lists every institute of the person and none of anyone else', async () => {
    const found = await findOwnMemberships(db, person);

    expect(found.map((row) => row.tenantId).sort()).toEqual(institutes.slice(0, 2).sort());
    expect(found.map((row) => row.role).sort()).toEqual(['owner', 'teacher']);
  });

  it('leaves the application as it was afterwards', async () => {
    await findOwnMemberships(db, person);

    // Still no rows without an institute. A used connection gives an empty setting.
    await expect(db.membership.findMany()).rejects.toThrow(
      /app\.tenant_id|invalid input syntax for type uuid/,
    );
  });

  it.each([
    'SELECT * FROM branches',
    'SELECT all_branches FROM memberships',
    "UPDATE memberships SET role = 'owner'",
    'SELECT * FROM users',
  ])('gives the login role no more than it needs: %s', async (statement) => {
    const run = db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.user_id', ${person}, true)`;
      await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
      await tx.$executeRawUnsafe(statement);
    });

    await expect(run).rejects.toThrow(/permission denied/);
  });
});
