import type { Branch, BranchList, SignedUp } from '@ims/contracts';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { SessionService } from '../session/session.service.js';
import type { Person, StaffRole } from './login-scenarios.js';
import { signupClient, type SignupWorld } from './signup-scenarios.js';

export interface AuditRow {
  action: string;
  recordId: string;
  oldValue: unknown;
  newValue: unknown;
}

export interface InstituteWorld extends SignupWorld {
  /** A new person in an institute that exists, with every branch or only some. */
  addMember(tenantId: string, role: StaffRole, branches: 'all' | string[]): Promise<Person>;
  /** The audit log of one institute, oldest first. */
  auditRows(tenantId: string): Promise<AuditRow[]>;
}

/** Calls the API as people of institutes that were made by signing up. */
export function instituteClient(world: InstituteWorld) {
  const { post, get, form, codeFor, cookieOf } = signupClient(world);
  const patch = (path: string, body: object, cookie: string) =>
    request(world.app().getHttpServer())
      .patch(`/api/v1/${path}`)
      .set('x-ims-client', 'web')
      .set('cookie', cookie)
      .send(body);

  async function owner(type = 'academy') {
    const phone = `+9200${String(randomInt(10_000_000)).padStart(7, '0')}`;
    const created = await post('signup', form(phone, await codeFor(phone), type));
    const { institute, branch } = created.body as unknown as SignedUp;
    return {
      id: institute.id,
      name: institute.name,
      branchId: branch.id,
      cookie: await cookieOf(phone),
    };
  }

  async function member(tenantId: string, role: StaffRole, branches: 'all' | string[]) {
    const { id } = await world.addMember(tenantId, role, branches);
    const { access } = await world.app().get(SessionService).start(id, 'password');
    return `__Host-access=${access}`;
  }

  return { post, get, patch, owner, member };
}

export function branchScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { post, get, patch, owner, member } = instituteClient(world);

  const add = async (cookie: string, name: string, more: object = {}) => {
    const { status, body } = await post('branches', { name, ...more }, cookie);
    expect(status).toBe(201);
    return body as unknown as Branch;
  };
  const names = async (cookie: string, query = '') => {
    const { data } = (await get(`branches${query}`, cookie)).body as BranchList;
    return data.map(({ name }) => name);
  };

  describe('branches', () => {
    it('are added and changed by an owner, and both are in the audit log', async () => {
      const { id, cookie } = await owner();
      const branch = await add(cookie, 'North branch', {
        city: 'Lahore',
        address: '12 Mall Road',
        phone: '042-111-222-333',
      });
      expect(branch).toEqual({
        id: branch.id,
        name: 'North branch',
        city: 'Lahore',
        address: '12 Mall Road',
        phone: '+9242111222333',
        status: 'active',
      });
      expect(await names(cookie)).toEqual(['Main branch', 'North branch']);

      const changed = await patch(`branches/${branch.id}`, { name: 'New', phone: null }, cookie);
      expect(changed.status).toBe(200);
      expect(changed.body).toEqual({ ...branch, name: 'New', phone: null });

      const log = (await world.auditRows(id)).filter(({ recordId }) => recordId === branch.id);
      expect(log.map(({ action }) => action)).toEqual(['branch.create', 'branch.update']);
      expect(log[1]).toMatchObject({
        oldValue: { name: 'North branch', phone: expect.stringMatching(/2333$/) as string },
        newValue: { name: 'New', phone: null },
      });
      expect(log[1]!.newValue).not.toHaveProperty('city');
    });

    it('become inactive and stay in the list, but one must be active', async () => {
      const { cookie, branchId } = await owner();
      const last = await patch(`branches/${branchId}`, { status: 'inactive' }, cookie);
      expect(last.body).toMatchObject({ status: 422, code: 'LAST_ACTIVE_BRANCH' });

      const second = await add(cookie, 'Second');
      const closed = await patch(`branches/${branchId}`, { status: 'inactive' }, cookie);
      expect(closed.body).toMatchObject({ status: 'inactive', name: 'Main branch' });
      expect(await names(cookie)).toEqual(['Main branch', 'Second']);
      expect(await names(cookie, '?status=active')).toEqual(['Second']);
      expect(await names(cookie, '?status=inactive')).toEqual(['Main branch']);
      expect((await patch(`branches/${second.id}`, { status: 'inactive' }, cookie)).status).toBe(
        422,
      );

      expect((await patch(`branches/${branchId}`, { status: 'active' }, cookie)).status).toBe(200);
      expect((await patch(`branches/${second.id}`, { status: 'inactive' }, cookie)).status).toBe(
        200,
      );
    });

    it('come in pages', async () => {
      const { cookie } = await owner();
      await add(cookie, 'Second');
      const first = (await get('branches?limit=1', cookie)).body as BranchList;
      expect(first).toMatchObject({ data: [{ name: 'Main branch' }], page: { hasMore: true } });
      const next = await get(`branches?limit=1&cursor=${first.page.nextCursor!}`, cookie);
      expect(next.body).toMatchObject({
        data: [{ name: 'Second' }],
        page: { hasMore: false, nextCursor: null },
      });
    });

    it('have different names within an institute only', async () => {
      const [one, two] = [await owner(), await owner()];
      const second = await add(one.cookie, 'Second');
      const same = await post('branches', { name: ' second ' }, one.cookie);
      expect(same).toMatchObject({ status: 409, body: { code: 'BRANCH_EXISTS' } });
      const renamed = await patch(`branches/${one.branchId}`, { name: 'SECOND' }, one.cookie);
      expect(renamed.status).toBe(409);
      // A change of capitals of its own name is fine.
      expect((await patch(`branches/${second.id}`, { name: 'SECOND' }, one.cookie)).status).toBe(
        200,
      );
      await add(two.cookie, 'Second');
    });

    it('of another institute do not exist', async () => {
      const [one, two] = [await owner(), await owner()];
      const refused = await patch(`branches/${two.branchId}`, { name: 'Mine' }, one.cookie);
      expect(refused.body).toMatchObject({ status: 404, code: 'NOT_FOUND' });
      expect(await names(two.cookie)).toEqual(['Main branch']);
      expect((await patch(`branches/${randomUUID()}`, { name: 'Mine' }, one.cookie)).status).toBe(
        404,
      );
    });

    it('are limited to the ones an admin has', async () => {
      const { id, cookie, branchId } = await owner();
      const second = await add(cookie, 'Second');
      const some = await member(id, 'admin', [branchId]);
      expect(await names(some)).toEqual(['Main branch']);
      expect((await patch(`branches/${branchId}`, { city: 'Multan' }, some)).status).toBe(200);
      expect((await patch(`branches/${second.id}`, { city: 'Multan' }, some)).status).toBe(404);
      const refused = await post('branches', { name: 'Third' }, some);
      expect(refused).toMatchObject({ status: 403, body: { code: 'NOT_PERMITTED' } });

      await add(await member(id, 'admin', 'all'), 'Third');
      expect(await names(cookie)).toEqual(['Main branch', 'Second', 'Third']);
    });

    it.each(['teacher', 'accountant'] as const)('are closed to a %s', async (role) => {
      const { id, branchId } = await owner();
      const cookie = await member(id, role, 'all');
      expect((await get('branches', cookie)).status).toBe(403);
      expect((await post('branches', { name: 'Mine' }, cookie)).status).toBe(403);
      expect((await patch(`branches/${branchId}`, { name: 'Mine' }, cookie)).status).toBe(403);
    });

    it.each([
      ['no name', {}],
      ['a name of one letter', { name: 'A' }],
      ['a foreign number', { name: 'Third', phone: '+1 212 555 0100' }],
      ['another institute', { name: 'Third', tenantId: randomUUID() }],
    ])('refuse %s', async (_, body) => {
      const { cookie } = await owner();
      expect((await post('branches', body, cookie)).status).toBe(400);
    });

    it('refuse an empty or unknown change', async () => {
      const { cookie, branchId } = await owner();
      for (const body of [{}, { status: 'deleted' }, { name: null }]) {
        expect((await patch(`branches/${branchId}`, body, cookie)).status).toBe(400);
      }
      expect((await patch('branches/1', { name: 'Fine' }, cookie)).status).toBe(400);
      expect((await get('branches', '')).status).toBe(401);
    });
  });
}
