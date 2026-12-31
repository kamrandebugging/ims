import { DEFAULT_ROLES, PERMISSIONS, ROLE_BASES, type RoleBase } from '@ims/contracts';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SessionService } from '../session/session.service.js';
import type { World } from './login-scenarios.js';
import { PERMISSION_TABLE, QUESTIONS } from './permission-table.js';

// Made up.
const PASSWORD = 'garden-bridge-64-دروازہ';

interface RoleBody {
  id: string;
  name: string;
  base: string;
  isSystem: boolean;
  permissions: { permission: string; scope: string }[];
}

const sorted = (list: { permission: string; scope: string }[]) =>
  list.map(({ permission, scope }) => `${permission}:${scope}`).sort();

/** The world needs the app to have the probe endpoints. */
export function permissionScenarios(world: World): void {
  beforeEach(async () => {
    await world.resetLimits();
  });

  const server = () => request(world.app().getHttpServer());
  const get = (path: string, cookie: string) =>
    server().get(`/api/v1/${path}`).set('cookie', cookie);
  const post = (path: string, cookie: string, body: object) =>
    server().post(`/api/v1/${path}`).set('x-ims-client', 'web').set('cookie', cookie).send(body);

  /** A person with their own institute, signed in. */
  async function signedIn(role: RoleBase) {
    const family = role === 'parent' || role === 'student';
    const person = await world.addPerson(role, family ? null : PASSWORD);
    const sessions = world.app().get(SessionService);
    const tokens = await sessions.start(person.id, family ? 'code' : 'password');
    return { person, cookie: `__Host-access=${tokens.access}` };
  }

  /** Signed in, with the password entered again, as a role change needs. */
  async function confirmed(role: RoleBase) {
    const signed = await signedIn(role);
    await post('auth/reauthenticate', signed.cookie, { password: PASSWORD });
    return signed;
  }

  const roleWith = (base: string, permissions: string[], name = 'Front desk') => ({
    name,
    base,
    permissions: permissions.map((permission) => ({ permission, scope: 'all' })),
  });

  describe('the permission table', () => {
    const cookies = new Map<RoleBase, string>();
    beforeAll(async () => {
      for (const role of ROLE_BASES) cookies.set(role, (await signedIn(role)).cookie);
    });

    it('has a row for every right the system knows', () => {
      const covered = PERMISSION_TABLE.flatMap((row) => [row.permission, row.lesser]);
      expect([...new Set(covered.filter(Boolean))].sort()).toEqual([...PERMISSIONS].sort());
    });

    it.each(QUESTIONS)('$action: the $role is "$cell"', async ({ role, asked }) => {
      for (const { permission, scope } of asked) {
        const response = await get(`probe/${permission}`, cookies.get(role)!);

        expect({
          permission,
          status: response.status,
          body: response.body as object,
        }).toMatchObject(
          scope
            ? { permission, status: 200, body: { scope } }
            : { permission, status: 403, body: { code: 'NOT_PERMITTED' } },
        );
      }
    });

    it('is what GET /me tells the web app', async () => {
      const me = await get('me', cookies.get('teacher')!);
      const body = me.body as { permissions: { permission: string; scope: string }[] };

      expect(sorted(body.permissions)).toEqual(sorted(DEFAULT_ROLES.teacher.grants));
      expect(me.body).toMatchObject({ allBranches: false, branchIds: [] });
    });
  });

  describe('a change to a member', () => {
    it('applies on the next request when the role changes', async () => {
      const { person, cookie } = await signedIn('admin');
      expect((await get('roles', cookie)).status).toBe(200);

      await world.changeRole(person, 'teacher');

      expect((await get('roles', cookie)).body).toMatchObject({ code: 'NOT_PERMITTED' });
    });

    it('applies on the next request when the person is removed', async () => {
      const { person, cookie } = await signedIn('admin');

      await world.removeFromInstitute(person);

      expect((await get('roles', cookie)).status).toBe(401);
    });
  });

  describe('roles of an institute', () => {
    it('are the six default ones at the start', async () => {
      const { cookie } = await signedIn('owner');
      const response = await get('roles', cookie);
      const { data } = response.body as { data: RoleBody[] };

      expect(data.map(({ name }) => name).sort()).toEqual([
        'Accountant',
        'Admin',
        'Owner',
        'Parent',
        'Student',
        'Teacher',
      ]);
      for (const role of data) {
        expect(role.isSystem).toBe(true);
        expect(sorted(role.permissions)).toEqual(
          sorted(DEFAULT_ROLES[role.base as RoleBase].grants),
        );
      }
    });

    it('are listed a page at a time', async () => {
      const { cookie } = await signedIn('owner');
      const names: string[] = [];
      let cursor = '';
      for (let page = 0; page < 3; page += 1) {
        const response = await get(`roles?limit=2${cursor}`, cookie);
        const body = response.body as {
          data: RoleBody[];
          page: { nextCursor: string | null; hasMore: boolean };
        };
        names.push(...body.data.map(({ name }) => name));
        expect(body.page.hasMore).toBe(page < 2);
        cursor = `&cursor=${body.page.nextCursor}`;
      }
      expect(new Set(names).size).toBe(6);
      expect((await get('roles?cursor=abc', cookie)).status).toBe(400);
    });

    it('can be added after the password, and the addition is recorded', async () => {
      const { person, cookie } = await signedIn('owner');
      const body = roleWith('admin', ['cash.create', 'fee.view']);

      expect((await post('roles', cookie, body)).body).toMatchObject({
        code: 'PASSWORD_REQUIRED',
      });
      await post('auth/reauthenticate', cookie, { password: PASSWORD });
      const created = await post('roles', cookie, body);

      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ name: 'Front desk', base: 'admin', isSystem: false });
      const list = (await get('roles', cookie)).body as { data: RoleBody[] };
      expect(list.data).toHaveLength(7);
      expect(await world.auditActions(person)).toEqual(['role.create']);

      expect((await post('roles', cookie, body)).body).toMatchObject({ code: 'ROLE_EXISTS' });
      const other = await signedIn('owner');
      const theirs = (await get('roles', other.cookie)).body as { data: RoleBody[] };
      expect(theirs.data).toHaveLength(6);
    });

    it('give a member exactly their rights', async () => {
      const { person, cookie } = await confirmed('admin');
      const created = await post('roles', cookie, roleWith('admin', ['cash.create']));

      await world.assignRole(person, (created.body as RoleBody).id);

      expect((await get('probe/cash.create', cookie)).status).toBe(200);
      expect((await get('probe/staff.manage', cookie)).status).toBe(403);
    });

    it('never give a right the maker does not have', async () => {
      const admin = await confirmed('admin');

      // Profit is for owners and accountants only.
      const profit = await post('roles', admin.cookie, roleWith('admin', ['profit.view']));
      expect(profit.body).toMatchObject({ status: 403, code: 'CANNOT_GRANT' });
      const approve = await post('roles', admin.cookie, roleWith('admin', ['refund.approve']));
      expect(approve.body).toMatchObject({ code: 'CANNOT_GRANT' });

      // Someone who only manages staff cannot hand out money rights.
      const made = await post('roles', admin.cookie, roleWith('admin', ['staff.manage'], 'HR'));
      await world.assignRole(admin.person, (made.body as RoleBody).id);
      const wider = await post('roles', admin.cookie, roleWith('admin', ['cash.create'], 'Till'));
      expect(wider.body).toMatchObject({ code: 'CANNOT_GRANT' });
    });

    it('keep a teacher role inside what a teacher may do', async () => {
      const { cookie } = await confirmed('owner');

      const wide = await post('roles', cookie, roleWith('teacher', ['staff.manage']));
      expect(wide.body).toMatchObject({ status: 422, code: 'ROLE_TOO_WIDE' });
      // Also the same right for more records than a teacher sees.
      const all = await post('roles', cookie, roleWith('teacher', ['student.view']));
      expect(all.body).toMatchObject({ code: 'ROLE_TOO_WIDE' });

      const own = await post('roles', cookie, {
        name: 'Assistant',
        base: 'teacher',
        permissions: [{ permission: 'attendance.mark', scope: 'own' }],
      });
      expect(own.status).toBe(201);
    });

    it.each([
      ['an owner role', roleWith('owner', ['staff.manage'])],
      ['an unknown right', roleWith('admin', ['everything.do'])],
      ['the same right twice', roleWith('admin', ['fee.view', 'fee.view'])],
      ['no rights at all', roleWith('admin', [])],
      [
        'a limit that no endpoint would apply',
        { name: 'HR', base: 'admin', permissions: [{ permission: 'staff.manage', scope: 'own' }] },
      ],
      ['an institute of its own choice', { ...roleWith('admin', ['fee.view']), tenantId: 'x' }],
    ])('refuse %s', async (_, body) => {
      const { cookie } = await confirmed('owner');

      expect((await post('roles', cookie, body)).status).toBe(400);
    });
  });
}
