import { randomUUID } from 'node:crypto';
import {
  Body,
  Controller,
  Get,
  Inject,
  type INestApplication,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { branchQuerySchema } from '@ims/contracts';
import { createPrismaClient, PrismaClient, withInstitute } from '@ims/db';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { assertCanGiveBranches, assertInBranch, branchScope } from '../src/access/branch-scope.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { readEnv } from '../src/env.js';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../src/session/decorators.js';
import type { Principal, RequestAccess } from '../src/session/principal.js';
import { SessionService } from '../src/session/session.service.js';

/**
 * Branch limits against PostgreSQL. The branches themselves stand for the records of a
 * branch: the endpoints of this test use the shared filter as a module would.
 */
const givenSchema = z.strictObject({ allBranches: z.boolean(), branchIds: z.array(z.uuid()) });

@Controller('branch-records')
class BranchRecordsController {
  constructor(@Inject(PrismaClient) private readonly db: PrismaClient) {}

  @Get()
  @RequirePermission('staff.manage')
  list(
    @Query({ schema: branchQuerySchema }) query: z.infer<typeof branchQuerySchema>,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const id = await branchScope(tx, access, query.branch_id);
      const rows = await tx.branch.findMany({ where: { id }, orderBy: { name: 'asc' } });
      return {
        names: rows.map((row) => row.name),
        total: await tx.branch.count({ where: { id } }),
      };
    });
  }

  @Get(':id')
  @RequirePermission('staff.manage')
  one(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return withInstitute(this.db, principal.tenantId, async (tx) => {
      const row = await tx.branch.findFirst({ where: { id } });
      return assertInBranch(access, row && { ...row, branchId: row.id });
    });
  }

  @Post('give')
  @RequirePermission('staff.manage')
  give(
    @Body({ schema: givenSchema }) wanted: z.infer<typeof givenSchema>,
    @CurrentAccess() access: RequestAccess,
  ) {
    assertCanGiveBranches(access, wanted);
    return { allowed: true };
  }
}

const env = { ...readEnv(), LOG_LEVEL: 'silent' as const };
const institute = randomUUID();
const otherInstitute = randomUUID();
const [north, south, elsewhere] = [randomUUID(), randomUUID(), randomUUID()];

let app: INestApplication<Server>;
let db: PrismaClient;
let owner: { id: string; cookie: string };
let admin: { id: string; cookie: string };

async function member(role: 'owner' | 'admin', branchIds: string[]) {
  const user = await db.user.create({
    data: { name: 'Test person', email: `${randomUUID()}@example.test` },
  });
  await withInstitute(db, institute, (tx) =>
    tx.membership.create({
      data: {
        tenantId: institute,
        userId: user.id,
        role,
        status: 'active',
        branches: { create: branchIds.map((branchId) => ({ branchId })) },
      },
    }),
  );
  const tokens = await app.get(SessionService).start(user.id, 'password');
  return { id: user.id, cookie: `__Host-access=${tokens.access}` };
}

beforeAll(async () => {
  db = createPrismaClient(env.DATABASE_URL);
  const module = await Test.createTestingModule({
    imports: [AppModule.register(env)],
    controllers: [BranchRecordsController],
  }).compile();
  app = configureApp(module.createNestApplication<INestApplication<Server>>());
  await app.init();

  for (const [tenantId, branches] of [
    [
      institute,
      [
        [north, 'North'],
        [south, 'South'],
      ],
    ],
    [otherInstitute, [[elsewhere, 'Elsewhere']]],
  ] as const) {
    await withInstitute(db, tenantId, async (tx) => {
      await tx.tenant.create({
        data: { id: tenantId, name: 'Test institute', slug: `test-${tenantId}`, type: 'school' },
      });
      for (const [id, name] of branches) await tx.branch.create({ data: { id, tenantId, name } });
    });
  }
  owner = await member('owner', []);
  admin = await member('admin', [north]);
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

const get = (path: string, who: { cookie: string }) =>
  request(app.getHttpServer()).get(`/api/v1/branch-records${path}`).set('cookie', who.cookie);
const give = (who: { cookie: string }, body: object) =>
  request(app.getHttpServer())
    .post('/api/v1/branch-records/give')
    .set('x-ims-client', 'web')
    .set('cookie', who.cookie)
    .send(body);

describe('an admin limited to one branch', () => {
  it('sees only that branch in lists and totals', async () => {
    expect((await get('', admin)).body).toEqual({ names: ['North'], total: 1 });
    expect((await get(`?branch_id=${north}`, admin)).body).toEqual({ names: ['North'], total: 1 });
    expect((await get(`/${north}`, admin)).status).toBe(200);
  });

  it.each([
    ['another branch', south],
    ['a branch of another institute', elsewhere],
  ])('gets 404 for %s, by filter and by direct link', async (_, id) => {
    expect((await get(`?branch_id=${id}`, admin)).status).toBe(404);
    expect((await get(`/${id}`, admin)).status).toBe(404);
  });

  it('cannot give wider access than their own', async () => {
    expect((await give(admin, { allBranches: false, branchIds: [north] })).status).toBe(201);
    for (const wanted of [
      { allBranches: true, branchIds: [] },
      { allBranches: false, branchIds: [south] },
      { allBranches: false, branchIds: [north, south] },
    ]) {
      expect((await give(admin, wanted)).body).toMatchObject({ code: 'CANNOT_GRANT' });
    }
  });
});

describe('an owner', () => {
  it('sees every branch of the institute, and none of another', async () => {
    expect((await get('', owner)).body).toEqual({ names: ['North', 'South'], total: 2 });
    expect((await get(`/${south}`, owner)).status).toBe(200);
    expect((await get(`?branch_id=${elsewhere}`, owner)).status).toBe(404);
    expect((await get(`/${elsewhere}`, owner)).status).toBe(404);
    expect((await give(owner, { allBranches: true, branchIds: [] })).status).toBe(201);
  });

  it('sees a branch that is added later', async () => {
    await withInstitute(db, institute, (tx) =>
      tx.branch.create({ data: { tenantId: institute, name: 'West' } }),
    );

    expect((await get('', owner)).body).toMatchObject({ total: 3 });
    expect((await get('', admin)).body).toMatchObject({ total: 1 });
  });
});

describe('a move to another branch', () => {
  it('applies on the next request', async () => {
    await withInstitute(db, institute, async (tx) => {
      const where = { membership: { userId: admin.id } };
      await tx.membershipBranch.updateMany({ where, data: { branchId: south } });
    });

    expect((await get('', admin)).body).toEqual({ names: ['South'], total: 1 });
    expect((await get(`/${north}`, admin)).status).toBe(404);
  });
});
