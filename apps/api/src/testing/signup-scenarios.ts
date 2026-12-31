import type { Feature, Message, SignedUp } from '@ims/contracts';
import { INSTITUTE_TYPES, ROLE_BASES } from '@ims/contracts';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { stepAt, totpCode } from '../auth/totp.js';
import { SessionService } from '../session/session.service.js';
import type { World } from './login-scenarios.js';

export interface SignupWorld extends World {
  /** Messages to a number or address that may have no account yet, oldest first. */
  linkMessages(contact: string): Promise<Message[]>;
  /** What is stored about a person with this number. */
  account(phone: string): Promise<{ id: string; passwordHash: string | null } | null>;
  /** The audit actions of one institute. */
  auditOf(tenantId: string): Promise<string[]>;
  setFeature(tenantId: string, feature: Feature, enabled: boolean): Promise<unknown>;
}

// Made up.
export const SIGNUP_PASSWORD = 'market-candle-58-چراغ';

const PASSWORD = SIGNUP_PASSWORD;

// Never a real number: nothing in Pakistan starts with +920.
const newPhone = () => `+9200${String(randomInt(10_000_000)).padStart(7, '0')}`;

/** Calls the API as the web app would. */
export function signupClient(world: SignupWorld) {
  const post = async (path: string, body: object, cookie = '') => {
    const response = await request(world.app().getHttpServer())
      .post(`/api/v1/${path}`)
      .set('x-ims-client', 'web')
      .set('cookie', cookie)
      .send(body);
    return { status: response.status, body: response.body as Record<string, unknown> };
  };
  const get = (path: string, cookie: string) =>
    request(world.app().getHttpServer()).get(`/api/v1/${path}`).set('cookie', cookie);

  const form = (phone: string, code: string, type = 'academy', slug = `test-${randomUUID()}`) => ({
    phone,
    code,
    password: PASSWORD,
    ownerName: 'Test Owner',
    institute: { name: 'Test Institute', slug, type },
    branch: { name: 'Main branch', city: 'Lahore' },
  });

  async function codeFor(phone: string): Promise<string> {
    expect((await post('signup/code', { phone })).status).toBe(202);
    return (await world.linkMessages(phone)).at(-1)!.values['code']!;
  }

  /** Signs in as staff without the login steps, which have their own tests. */
  async function cookieOf(phone: string): Promise<string> {
    const { id } = (await world.account(phone))!;
    const tokens = await world.app().get(SessionService).start(id, 'password');
    return `__Host-access=${tokens.access}`;
  }

  return { post, get, form, codeFor, cookieOf };
}

export function signupScenarios(world: SignupWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });

  const { post, get, form, codeFor, cookieOf } = signupClient(world);

  describe('sign-up', () => {
    it.each(INSTITUTE_TYPES)('creates a complete %s', async (type) => {
      const phone = newPhone();
      const body = form(phone, await codeFor(phone), type);
      const created = await post('signup', body);

      expect(created).toMatchObject({
        status: 201,
        body: { institute: body.institute, branch: { name: 'Main branch' } },
      });
      const { institute } = created.body as unknown as SignedUp;
      expect(await world.auditOf(institute.id)).toEqual(['institute.create']);

      const cookie = await cookieOf(phone);
      expect((await get('me', cookie)).body).toMatchObject({
        user: { name: 'Test Owner' },
        institute: { id: institute.id, role: 'owner' },
        allBranches: true,
      });
      const roles = (await get('roles', cookie)).body as { data: { base: string }[] };
      expect(roles.data.map(({ base }) => base).sort()).toEqual([...ROLE_BASES].sort());
    });

    it('lets the owner log in with the password and an authenticator', async () => {
      const phone = newPhone();
      await post('signup', form(phone, await codeFor(phone)));

      const login = await post('auth/login', { identifier: phone, password: PASSWORD });
      expect(login.body).toMatchObject({ status: 'set_up_authenticator' });
      const { ticket } = login.body;
      const key = await post('auth/totp/setup', { ticket });
      const code = totpCode(key.body['secret'] as string, stepAt(Date.now()));
      expect((await post('auth/login/second-factor', { ticket, code })).status).toBe(200);
    });

    it('creates nothing without the right code', async () => {
      const phone = newPhone();
      const code = await codeFor(phone);
      const wrong = code === '000000' ? '000001' : '000000';

      expect((await post('signup', form(phone, wrong))).body).toMatchObject({
        status: 401,
        code: 'INVALID_CODE',
      });
      expect(await world.account(phone)).toBeNull();
    });

    it('does not accept an old code, a used code or the code of another purpose', async () => {
      const phone = newPhone();
      const old = await codeFor(phone);
      await world.expireCodes(phone);
      expect((await post('signup', form(phone, old))).status).toBe(401);

      const code = await codeFor(phone);
      expect((await post('signup', form(phone, code))).status).toBe(201);
      expect((await post('signup', form(phone, code))).status).toBe(401);

      const parent = await world.addPerson('parent', null);
      await post('auth/otp/request', { phone: parent.phone });
      const signIn = (await world.messagesTo(parent.phone)).at(-1)!.values['code']!;
      expect((await post('signup', form(parent.phone, signIn))).status).toBe(401);
    });

    it('leaves nothing behind when the web name is taken, and the code still works', async () => {
      const first = newPhone();
      const taken = form(first, await codeFor(first));
      expect((await post('signup', taken)).status).toBe(201);

      const phone = newPhone();
      const code = await codeFor(phone);
      // The same name in capitals is the same name.
      const slug = taken.institute.slug.toUpperCase();
      expect((await post('signup', form(phone, code, 'school', slug))).body).toMatchObject({
        status: 409,
        code: 'SLUG_TAKEN',
      });
      expect(await world.account(phone)).toBeNull();

      expect((await post('signup', form(phone, code, 'school'))).status).toBe(201);
    });

    it('refuses a weak password before the code is tried', async () => {
      const phone = newPhone();
      const body = form(phone, await codeFor(phone));

      const weak = await post('signup', { ...body, password: 'password1' });
      expect(weak.body).toMatchObject({ status: 422, code: 'WEAK_PASSWORD' });
      expect((await post('signup', body)).status).toBe(201);
    });

    it('adds an institute to an existing account only with its password', async () => {
      const owner = await world.addPerson('owner', PASSWORD);
      const before = await world.account(owner.phone);
      const body = form(owner.phone, await codeFor(owner.phone));

      const refused = await post('signup', { ...body, password: 'another-lamp-19-کرسی' });
      expect(refused.body).toMatchObject({ status: 403, code: 'ACCOUNT_EXISTS' });
      expect((await post('signup', body)).status).toBe(201);

      expect(await world.account(owner.phone)).toEqual(before);
      const me = (await get('me', await cookieOf(owner.phone))).body as { institutes: unknown[] };
      expect(me.institutes).toHaveLength(2);
    });

    it('gives a parent a password, so they can also own an institute', async () => {
      const parent = await world.addPerson('parent', null);
      const code = await codeFor(parent.phone);
      expect((await post('signup', form(parent.phone, code))).status).toBe(201);

      const account = await world.account(parent.phone);
      expect(account).toMatchObject({ id: parent.id });
      expect(account!.passwordHash).toMatch(/^\$argon2id\$/);
    });

    it('creates one institute when the same request arrives twice at once', async () => {
      const phone = newPhone();
      const code = await codeFor(phone);
      const answers = await Promise.all([
        post('signup', form(phone, code)),
        post('signup', form(phone, code)),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual([201, 401]);
    });

    it('limits codes and tries for one number', async () => {
      const phone = newPhone();
      for (let n = 0; n < 3; n += 1) await codeFor(phone);
      expect((await post('signup/code', { phone })).status).toBe(429);

      for (let n = 0; n < 5; n += 1) await post('signup', form(phone, '000000'));
      expect((await post('signup', form(phone, '000000'))).status).toBe(429);
    });

    it('limits the codes one address can ask for', async () => {
      for (let n = 0; n < 10; n += 1) {
        expect((await post('signup/code', { phone: newPhone() })).status).toBe(202);
      }
      expect((await post('signup/code', { phone: newPhone() })).status).toBe(429);
    });

    it.each([
      ['a foreign number', { phone: '+1 212 555 0100 99' }],
      ['an unknown type', { institute: { name: 'Test', slug: 'test-x', type: 'university' } }],
      [
        'a web name with spaces',
        { institute: { name: 'Test', slug: 'my school', type: 'school' } },
      ],
      ['an institute id of its own choice', { tenantId: randomUUID() }],
    ])('refuses %s', async (_, wrong) => {
      expect((await post('signup', { ...form(newPhone(), '123456'), ...wrong })).status).toBe(400);
    });
  });
}
