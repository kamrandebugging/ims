import type { RoleList, Staff } from '@ims/contracts';
import { PrismaClient, type Prisma, withInstitute } from '@ims/db';
import { randomInt, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { INVITATION_HOURS } from '../staff/invitations.service.js';
import { instituteClient, type InstituteWorld } from './institute-scenarios.js';

// Made up.
const PASSWORD = 'river-lantern-41-چراغ';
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
    return { contact, cookie: await client.cookieOf(contact) };
  }
  const inDatabase = <T>(tenantId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) =>
    withInstitute(world.app().get(PrismaClient), tenantId, work);

  return { ...client, roleId, invite, linkTo, accept, join, inDatabase };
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
