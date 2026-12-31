import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { stepAt, totpCode } from '../auth/totp.js';
import type { Person, StaffRole, World } from './login-scenarios.js';

// Made up.
const PASSWORD = 'garden-bridge-64-دروازہ';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ago = (milliseconds: number) => new Date(Date.now() - milliseconds);

interface Body {
  status?: string;
  code?: string;
  ticket?: string;
  secret?: string;
  user?: { id: string; name: string };
  institute?: { id: string; role: string };
  institutes?: { id: string; role: string }[];
}

/** The cookies a browser would hold. */
type Jar = Record<string, string>;

export function sessionScenarios(world: World): void {
  beforeEach(async () => {
    await world.resetLimits();
  });

  const server = () => request(world.app().getHttpServer());

  function read(response: request.Response, jar: Jar) {
    const headers = response.headers as Record<string, string | string[] | undefined>;
    const set = [headers['set-cookie'] ?? []].flat();
    for (const line of set) {
      const [pair = ''] = line.split(';');
      const at = pair.indexOf('=');
      jar[pair.slice(0, at)] = pair.slice(at + 1);
    }
    return { status: response.status, body: response.body as Body, set, jar };
  }

  const header = (jar: Jar) =>
    Object.entries(jar)
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');

  const post = async (path: string, body: object = {}, jar: Jar = {}) =>
    read(
      await server()
        .post(`/api/v1/auth/${path}`)
        .set('x-ims-client', 'web')
        .set('cookie', header(jar))
        .send(body),
      { ...jar },
    );

  const me = async (jar: Jar) =>
    read(await server().get('/api/v1/me').set('cookie', header(jar)), { ...jar });

  /** A parent or student signs in with a code. */
  async function codeLogin(person: Person) {
    await post('otp/request', { phone: person.phone });
    const code = (await world.messagesTo(person.phone)).at(-1)!.values['code']!;
    return post('otp/verify', { phone: person.phone, code });
  }

  /** A teacher signs in with the password and the code from a message. */
  async function teacherLogin(person: Person) {
    const { body } = await post('login', { identifier: person.email, password: PASSWORD });
    const code = (await world.messagesTo(person.phone)).at(-1)!.values['code']!;
    return post('login/second-factor', { ticket: body.ticket, code });
  }

  /** An owner signs in with the password and a new authenticator. */
  async function ownerLogin(person: Person) {
    const { body } = await post('login', { identifier: person.email, password: PASSWORD });
    const key = await post('totp/setup', { ticket: body.ticket });
    const code = totpCode(key.body.secret!, stepAt(Date.now()));
    return post('login/second-factor', { ticket: body.ticket, code });
  }

  async function signedIn(role: StaffRole) {
    const family = role === 'parent' || role === 'student';
    const person = await world.addPerson(role, family ? null : PASSWORD);
    const login = family ? codeLogin : role === 'teacher' ? teacherLogin : ownerLogin;
    const done = await login(person);
    expect(done.status).toBe(200);
    return { person, jar: done.jar, set: done.set };
  }

  describe('tokens', () => {
    it('are cookies that scripts and other sites cannot read', async () => {
      const { set } = await signedIn('parent');

      const flags = 'Path=/; HttpOnly; Secure; SameSite=Lax';
      expect(set).toHaveLength(2);
      expect(set[0]).toMatch(new RegExp(`^__Host-access=[\\w.-]+; Max-Age=600; ${flags}$`));
      expect(set[1]).toMatch(new RegExp(`^__Host-refresh=[\\w-]{43}; Max-Age=2592000; ${flags}$`));
      expect(set.join()).not.toContain('Domain');
    });

    it('carry the user, institute and session only', async () => {
      const { person, jar } = await signedIn('parent');

      const payload = jar['__Host-access']!.split('.')[1]!;
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as object;

      expect(Object.keys(claims).sort()).toEqual(['exp', 'iat', 'sid', 'sub', 'tid']);
      expect(JSON.stringify(claims)).not.toContain(person.phone);
    });

    it('give access to the person, and only when genuine', async () => {
      const { person, jar } = await signedIn('teacher');

      const answer = await me(jar);

      expect(answer.status).toBe(200);
      expect(answer.body.user).toEqual({ id: person.id, name: 'Test person' });
      expect(answer.body.institute?.role).toBe('teacher');
      expect((await me({})).body.code).toBe('NOT_LOGGED_IN');
      const forged = jar['__Host-access']!.replace(/.{4}$/, 'AAAA');
      expect((await me({ '__Host-access': forged })).status).toBe(401);
    });

    it('are stored only as a hash', async () => {
      const { person, jar } = await signedIn('parent');

      await expect(world.stored(person)).resolves.not.toContain(jar['__Host-refresh']);
    });
  });

  describe('refresh', () => {
    it('gives a new pair and ends the session when an old token returns', async () => {
      const { person, jar } = await signedIn('parent');
      const renewed = await post('refresh', {}, jar);
      expect(renewed.status).toBe(200);
      expect(renewed.jar['__Host-refresh']).not.toBe(jar['__Host-refresh']);
      expect((await me(renewed.jar)).status).toBe(200);

      await world.setUsedTokens(person, ago(60_000));
      const reused = await post('refresh', {}, jar);

      expect(reused.body.code).toBe('SESSION_ENDED');
      // The newer tokens die too, also the access token that has time left.
      expect((await me(renewed.jar)).status).toBe(401);
      expect((await post('refresh', {}, renewed.jar)).status).toBe(401);
    });

    it('keeps the session when two honest requests meet', async () => {
      const { jar } = await signedIn('parent');

      const both = await Promise.all([post('refresh', {}, jar), post('refresh', {}, jar)]);

      expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
      const winner = both.find(({ status }) => status === 200)!;
      expect((await me(winner.jar)).status).toBe(200);
      expect((await post('refresh', {}, winner.jar)).status).toBe(200);
    });

    it('refuses a missing or made-up token', async () => {
      expect((await post('refresh')).status).toBe(401);
      expect((await post('refresh', {}, { '__Host-refresh': 'made-up' })).status).toBe(401);
    });
  });

  describe('time limits', () => {
    it.each([
      ['owner', 7 * HOUR, 8 * HOUR, 6 * DAY],
      ['teacher', 6 * DAY, 7 * DAY, 29 * DAY],
      ['parent', 29 * DAY, 30 * DAY, 89 * DAY],
    ] as const)('end the login of a %s that was idle', async (role, idleOk, idleOver, ageOk) => {
      const { person, jar } = await signedIn(role);

      await world.setSessions(person, { createdAt: ago(ageOk), lastUsedAt: ago(idleOk) });
      const renewed = await post('refresh', {}, jar);
      expect(renewed.status).toBe(200);

      await world.setSessions(person, { lastUsedAt: ago(idleOver) });
      expect((await post('refresh', {}, renewed.jar)).status).toBe(401);
    });

    it.each([
      ['owner', 7 * DAY],
      ['teacher', 30 * DAY],
      ['parent', 90 * DAY],
    ] as const)('end the login of a %s also when it is in use', async (role, age) => {
      const { person, jar } = await signedIn(role);

      await world.setSessions(person, { createdAt: ago(age), lastUsedAt: new Date() });

      expect((await me(jar)).status).toBe(401);
      expect((await post('refresh', {}, jar)).status).toBe(401);
    });
  });

  describe('the end of a session', () => {
    it('comes with logout, for that browser only', async () => {
      const { person, jar } = await signedIn('parent');
      const other = await codeLogin(person);

      const out = await post('logout', {}, jar);

      expect(out.set).toEqual([
        expect.stringContaining('__Host-access=; Max-Age=0'),
        expect.stringContaining('__Host-refresh=; Max-Age=0'),
      ]);
      expect((await me(jar)).status).toBe(401);
      expect((await post('refresh', {}, jar)).status).toBe(401);
      expect((await me(other.jar)).status).toBe(200);
    });

    it('works with only the access token, and without any', async () => {
      const { jar } = await signedIn('parent');

      await post('logout', {}, { '__Host-access': jar['__Host-access']! });

      expect((await me(jar)).status).toBe(401);
      expect((await post('logout')).status).toBe(200);
    });

    it('comes to every session after a password reset', async () => {
      const { person, jar } = await signedIn('owner');
      await post('password/forgot', { identifier: person.email });
      const link = (await world.messagesTo(person.phone)).at(-1)!.values['link']!;

      await post('password/reset', { token: link.split('#')[1], password: 'river-stone-93-نیا' });

      expect((await me(jar)).status).toBe(401);
      expect((await post('refresh', {}, jar)).status).toBe(401);
    });

    it('comes at once when the person is removed', async () => {
      const { person, jar } = await signedIn('teacher');

      await world.removeFromInstitute(person);

      expect((await me(jar)).status).toBe(401);
      expect((await post('refresh', {}, jar)).status).toBe(401);
    });
  });

  describe('institutes', () => {
    it('can be switched, to the ones the person belongs to', async () => {
      const person = await world.addPerson('parent', null);
      const second = await world.addToInstitute(person, 'parent');
      const { jar } = await codeLogin(person);
      const before = (await me(jar)).body;
      expect(before.institutes).toHaveLength(2);
      const other = before.institutes!.find(({ id }) => id !== before.institute!.id)!;

      const switched = await post('institute', { tenantId: other.id }, jar);

      expect(switched.status).toBe(200);
      expect((await me(switched.jar)).body.institute?.id).toBe(other.id);
      // The token of the first institute is finished.
      expect((await me(jar)).status).toBe(401);
      const foreign = '01900000-0000-7000-8000-000000000999';
      expect((await post('institute', { tenantId: foreign }, switched.jar)).status).toBe(404);
      await world.removeFromInstitute(person, second);
    });

    it('of a teacher who is also a parent are kept apart by the way of logging in', async () => {
      const person = await world.addPerson('teacher', PASSWORD);
      await world.addToInstitute(person, 'parent');

      const asTeacher = (await me((await teacherLogin(person)).jar)).body;
      const asParent = (await me((await codeLogin(person)).jar)).body;

      expect(asTeacher.institutes?.map(({ role }) => role)).toEqual(['teacher']);
      expect(asParent.institutes?.map(({ role }) => role)).toEqual(['parent']);
    });
  });

  describe('entering the password again', () => {
    it('is accepted only with the right password, and never from a code login', async () => {
      const staff = await signedIn('teacher');
      const family = await signedIn('parent');

      const wrong = await post('reauthenticate', { password: 'not the password' }, staff.jar);
      expect(wrong.body.code).toBe('WRONG_PASSWORD');
      expect((await post('reauthenticate', { password: PASSWORD }, staff.jar)).status).toBe(200);
      expect((await post('reauthenticate', { password: PASSWORD }, family.jar)).status).toBe(403);
      expect((await post('reauthenticate', { password: PASSWORD })).status).toBe(401);
    });
  });
}
