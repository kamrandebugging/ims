import type { RoleList, Staff } from '@ims/contracts';
import { PrismaClient, type Prisma, withInstitute } from '@ims/db';
import { randomInt, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { INVITATION_HOURS } from '../staff/invitations.service.js';
import { instituteClient, type InstituteWorld } from './institute-scenarios.js';
import { SIGNUP_PASSWORD } from './signup-scenarios.js';

// Made up.
const PASSWORD = 'river-lantern-41-چراغ';
/** Of an owner who signed up. */
const OWNER_PASSWORD = SIGNUP_PASSWORD;
// Never a real number: nothing in Pakistan starts with +920.
const newPhone = () => `+9200${String(randomInt(10_000_000)).padStart(7, '0')}`;
const EVERYWHERE = { allBranches: true, branchIds: [] };
const only = (...branchIds: string[]) => ({ allBranches: false, branchIds });

/** Calls the API as an institute that adds staff. */
export function staffClient(world: InstituteWorld) {
  const client = instituteClient(world);
  const { post, get } = client;

  const roleId = async (cookie: string, base: string) => {
    const { data } = (await get('roles', cookie)).body as RoleList;
    return data.find((role) => role.base === base)!.id;
  };
  const invite = async (cookie: string, base: string, more: object = {}) =>
    post(
      'staff/invitations',
      {
        name: 'New Person',
        contact: newPhone(),
        roleId: await roleId(cookie, base),
        ...EVERYWHERE,
        ...more,
      },
      cookie,
    );
  const linkTo = async (contact: string) =>
    (await world.linkMessages(contact)).at(-1)!.values['link']!.split('#')[1]!;
  const accept = (token: string, password = PASSWORD) =>
    post(`invitations/${encodeURIComponent(token)}/accept`, { password });

  /** Invites somebody who joins at once. */
  async function join(cookie: string, base: string, more: object = {}) {
    const contact = newPhone();
    const { status, body } = await invite(cookie, base, { contact, ...more });
    expect({ status, body }).toMatchObject({ status: 201 });
    expect((await accept(await linkTo(contact))).status).toBe(200);
    const { id: userId } = (await world.account(contact))!;
    return { contact, userId, cookie: await client.cookieOf(contact) };
  }
  /** The id under which the institute manages a person. */
  const staffId = (tenantId: string, userId: string) =>
    inDatabase(tenantId, async (tx) => {
      return (await tx.membership.findFirst({ where: { tenantId, userId } }))!.id;
    });
  const confirmPassword = async (cookie: string, password = PASSWORD) =>
    expect((await post('auth/reauthenticate', { password }, cookie)).status).toBe(200);
  const inDatabase = <T>(tenantId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) =>
    withInstitute(world.app().get(PrismaClient), tenantId, work);

  return {
    ...client,
    roleId,
    invite,
    linkTo,
    accept,
    join,
    staffId,
    confirmPassword,
    inDatabase,
  };
}

export function invitationScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { post, get, remove, owner, member, invite, linkTo, accept, cookieOf, inDatabase } =
    staffClient(world);
  const again = (id: string, cookie: string) =>
    post(`staff/invitations/${id}/send-again`, {}, cookie);

  describe('a staff invitation', () => {
    it('lets one person join once, with the chosen role and branch', async () => {
      const { id, name, branchId, cookie } = await owner();
      const contact = newPhone();
      const { status, body } = await invite(cookie, 'teacher', { contact, ...only(branchId) });
      const staff = body as unknown as Staff;
      expect({ status, staff }).toMatchObject({
        status: 201,
        staff: {
          status: 'invited',
          name: 'New Person',
          phone: contact,
          email: null,
          role: 'teacher',
          roleName: 'Teacher',
          ...only(branchId),
        },
      });
      const hours = (Date.parse(staff.invitationExpiresAt!) - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(INVITATION_HOURS - 0.1);
      expect(hours).toBeLessThanOrEqual(INVITATION_HOURS);

      const [message] = await world.linkMessages(contact);
      expect(message).toMatchObject({
        template: 'staff_invitation',
        values: { institute: name, hours: '72' },
      });
      const token = await linkTo(contact);
      const stored = await inDatabase(id, (tx) => tx.staffInvitation.findMany({ where: {} }));
      expect(JSON.stringify([stored, body])).not.toContain(token);

      expect(await accept(token)).toEqual({
        status: 200,
        body: { status: 'joined', institute: { name } },
      });
      expect((await accept(token)).body).toMatchObject({ code: 'INVALID_INVITATION' });

      const me = await get('me', await cookieOf(contact));
      expect(me.body).toMatchObject({
        user: { name: 'New Person' },
        institute: { id, role: 'teacher' },
        ...only(branchId),
      });
      expect((await world.auditRows(id)).slice(1).map(({ action }) => action)).toEqual([
        'staff.invite',
        'staff.join',
      ]);
    });

    it('goes to an email address too, and the person logs in with it', async () => {
      const { cookie } = await owner();
      const contact = `New.${randomUUID()}@Example.test`;
      expect((await invite(cookie, 'teacher', { contact })).status).toBe(201);
      expect((await accept(await linkTo(contact.toLowerCase()))).status).toBe(200);
      const login = await post('auth/login', { identifier: contact, password: PASSWORD });
      expect(login.body).toMatchObject({ status: 'second_factor' });
    });

    it('can be sent again, and then only the new link works', async () => {
      const { cookie } = await owner();
      const contact = newPhone();
      const { id } = (await invite(cookie, 'teacher', { contact })).body as unknown as Staff;
      const first = await linkTo(contact);
      expect((await again(id, cookie)).status).toBe(200);
      const second = await linkTo(contact);

      expect(second).not.toBe(first);
      expect((await accept(first)).body).toMatchObject({ code: 'INVALID_INVITATION' });
      expect((await accept(second)).status).toBe(200);
      expect((await again(id, cookie)).status).toBe(404);
    });

    it('does nothing after it is cancelled, and the person can be invited again', async () => {
      const { cookie } = await owner();
      const contact = newPhone();
      const { id } = (await invite(cookie, 'teacher', { contact })).body as unknown as Staff;
      expect((await invite(cookie, 'teacher', { contact })).body).toMatchObject({
        code: 'INVITATION_EXISTS',
      });
      const token = await linkTo(contact);
      expect((await remove(`staff/invitations/${id}`, {}, cookie)).status).toBe(200);
      expect((await remove(`staff/invitations/${id}`, {}, cookie)).status).toBe(404);
      expect((await accept(token)).body).toMatchObject({ code: 'INVALID_INVITATION' });
      expect((await invite(cookie, 'teacher', { contact })).status).toBe(201);
    });

    it('is not for somebody who already belongs to the institute', async () => {
      const { cookie, phone } = await owner();
      expect((await invite(cookie, 'teacher', { contact: phone })).body).toMatchObject({
        status: 409,
        code: 'ALREADY_MEMBER',
      });
    });

    it('of another institute, or without the right, is out of reach', async () => {
      const [one, two] = [await owner(), await owner()];
      const { id } = (await invite(one.cookie, 'teacher')).body as unknown as Staff;
      expect((await again(id, two.cookie)).status).toBe(404);
      expect((await remove(`staff/invitations/${id}`, {}, two.cookie)).status).toBe(404);
      const teacher = await member(one.id, 'teacher', 'all');
      expect((await again(id, teacher)).status).toBe(403);
      expect((await post('staff/invitations', {}, teacher)).status).toBe(403);
    });

    it('is limited, because every one sends a message', async () => {
      const { cookie } = await owner();
      const { id } = (await invite(cookie, 'teacher')).body as unknown as Staff;
      for (let sent = 1; sent < 5; sent += 1) expect((await again(id, cookie)).status).toBe(200);
      expect((await again(id, cookie)).status).toBe(429);
    });

    it.each([
      ['no contact', { contact: '' }],
      ['a contact that is neither', { contact: 'somebody' }],
      ['a foreign number', { contact: '+1 202 555 0100' }],
      ['no branch', only()],
      ['all branches and a list', { allBranches: true, branchIds: [randomUUID()] }],
      ['another institute', { tenantId: randomUUID() }],
    ])('refuses %s', async (_, wrong) => {
      expect((await invite((await owner()).cookie, 'teacher', wrong)).status).toBe(400);
    });
  });
}

export function staffAccessScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { post, get, put, owner, roleId, invite, join, staffId, confirmPassword } =
    staffClient(world);

  /** An institute with two branches, a full admin and an admin of the first branch. */
  async function setUp() {
    const boss = await owner();
    const second = await post('branches', { name: 'Second' }, boss.cookie);
    const north = boss.branchId;
    const south = second.body['id'] as string;
    return { boss, north, south };
  }

  describe('the access of staff', () => {
    it('is limited to the chosen branch, and a change applies on the next request', async () => {
      const { boss, north, south } = await setUp();
      const teacher = await join(boss.cookie, 'teacher', only(north));
      expect((await get('me', teacher.cookie)).body).toMatchObject(only(north));

      const id = await staffId(boss.id, teacher.userId);
      const changed = await put(`staff/${id}/branches`, only(south), boss.cookie);
      expect(changed.body).toMatchObject({ id, status: 'active', ...only(south) });
      expect((await get('me', teacher.cookie)).body).toMatchObject(only(south));
      await put(`staff/${id}/branches`, EVERYWHERE, boss.cookie);
      expect((await get('me', teacher.cookie)).body).toMatchObject(EVERYWHERE);

      expect((await world.auditRows(boss.id)).at(-1)).toMatchObject({
        action: 'staff.branches_change',
        recordId: id,
        oldValue: only(south),
        newValue: EVERYWHERE,
      });
    });

    it('changes with the role, after the password was entered again', async () => {
      const { boss, north } = await setUp();
      const person = await join(boss.cookie, 'teacher', only(north));
      const id = await staffId(boss.id, person.userId);
      const admin = { roleId: await roleId(boss.cookie, 'admin') };
      expect((await get('branches', person.cookie)).status).toBe(403);

      expect((await put(`staff/${id}/role`, admin, boss.cookie)).body).toMatchObject({
        code: 'PASSWORD_REQUIRED',
      });
      await confirmPassword(boss.cookie, OWNER_PASSWORD);
      const changed = await put(`staff/${id}/role`, admin, boss.cookie);
      expect(changed.body).toMatchObject({ role: 'admin', roleName: 'Admin', ...only(north) });
      expect((await get('branches', person.cookie)).status).toBe(200);
      expect((await world.auditRows(boss.id)).at(-1)).toMatchObject({
        action: 'staff.role_change',
        oldValue: { role: 'teacher' },
        newValue: { role: 'admin' },
      });
    });

    it('can come from a role that the institute made', async () => {
      const { boss } = await setUp();
      await confirmPassword(boss.cookie, OWNER_PASSWORD);
      const role = await post(
        'roles',
        {
          name: 'Front desk',
          base: 'admin',
          permissions: [{ permission: 'fee.view', scope: 'all' }],
        },
        boss.cookie,
      );
      const person = await join(boss.cookie, 'admin', { roleId: role.body['id'] });
      const me = (await get('me', person.cookie)).body as { permissions: object[] };
      expect(me.permissions).toEqual([{ permission: 'fee.view', scope: 'all' }]);
    });

    it('is never wider than that of the admin who gives it', async () => {
      const { boss, north, south } = await setUp();
      const admin = await join(boss.cookie, 'admin', only(north));
      const id = await staffId(boss.id, (await join(boss.cookie, 'teacher', only(north))).userId);

      for (const wide of [EVERYWHERE, only(south), only(north, south)]) {
        expect((await invite(admin.cookie, 'teacher', wide)).body).toMatchObject({
          code: 'CANNOT_GRANT',
        });
        const changed = await put(`staff/${id}/branches`, wide, admin.cookie);
        expect(changed.body).toMatchObject({ code: 'CANNOT_GRANT' });
      }
      expect((await invite(admin.cookie, 'teacher', only(north))).status).toBe(201);
      // An owner and an accountant see profits, which an admin does not.
      const full = await join(boss.cookie, 'admin');
      for (const role of ['owner', 'accountant']) {
        expect((await invite(full.cookie, role)).body).toMatchObject({ code: 'CANNOT_GRANT' });
      }
      await confirmPassword(full.cookie);
      const promoted = await put(
        `staff/${id}/role`,
        { roleId: await roleId(boss.cookie, 'owner') },
        full.cookie,
      );
      expect(promoted.body).toMatchObject({ code: 'CANNOT_GRANT' });
    });

    it('of staff outside the branches of an admin is out of reach', async () => {
      const { boss, north, south } = await setUp();
      const admin = await join(boss.cookie, 'admin', only(north));
      for (const branches of [only(south), only(north, south), EVERYWHERE]) {
        const { userId } = await join(boss.cookie, 'teacher', branches);
        const id = await staffId(boss.id, userId);
        expect((await put(`staff/${id}/branches`, only(north), admin.cookie)).status).toBe(404);
      }
      const other = await owner();
      const theirs = await staffId(other.id, (await world.account(other.phone))!.id);
      expect((await put(`staff/${theirs}/branches`, EVERYWHERE, boss.cookie)).status).toBe(404);
      const foreign = await put(
        `staff/${await staffId(boss.id, admin.userId)}/branches`,
        only(other.branchId),
        boss.cookie,
      );
      expect(foreign.status).toBe(404);
      expect((await invite(boss.cookie, 'parent')).status).toBe(404);
    });

    it('of an owner covers all branches, and only an owner changes it', async () => {
      const { boss, north } = await setUp();
      expect((await invite(boss.cookie, 'owner', only(north))).body).toMatchObject({
        code: 'OWNER_BRANCHES',
      });
      const id = await staffId(boss.id, (await world.account(boss.phone))!.id);
      expect((await put(`staff/${id}/branches`, only(north), boss.cookie)).status).toBe(422);
      const teacher = { roleId: await roleId(boss.cookie, 'teacher') };
      const admin = await join(boss.cookie, 'admin');
      await confirmPassword(admin.cookie);
      expect((await put(`staff/${id}/role`, teacher, admin.cookie)).status).toBe(403);

      await confirmPassword(boss.cookie, OWNER_PASSWORD);
      expect((await put(`staff/${id}/role`, teacher, boss.cookie)).body).toMatchObject({
        code: 'LAST_OWNER',
      });
      const next = await staffId(boss.id, admin.userId);
      const promoted = await put(
        `staff/${next}/role`,
        { roleId: await roleId(boss.cookie, 'owner') },
        boss.cookie,
      );
      expect(promoted.body).toMatchObject({ role: 'owner', ...EVERYWHERE });
      expect((await put(`staff/${id}/role`, teacher, boss.cookie)).status).toBe(200);
    });
  });
}
