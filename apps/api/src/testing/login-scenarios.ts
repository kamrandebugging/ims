import type { INestApplication } from '@nestjs/common';
import type { Message } from '@ims/contracts';
import type { Server } from 'node:http';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { stepAt, totpCode } from '../auth/totp.js';

export type StaffRole = 'owner' | 'admin' | 'teacher' | 'accountant' | 'parent' | 'student';

export interface Person {
  id: string;
  email: string;
  phone: string;
}

/** What the scenarios need from their surroundings: a fake database or the real one. */
export interface World {
  app(): INestApplication<Server>;
  addPerson(role: StaffRole | null, password: string | null): Promise<Person>;
  changeRole(person: Person, role: StaffRole): Promise<void>;
  /** Gives the person a role their institute made. */
  assignRole(person: Person, roleId: string): Promise<void>;
  /** The actions in the audit log of the person's institute. */
  auditActions(person: Person): Promise<string[]>;
  /** The messages queued for one phone number or address, oldest first. */
  messagesTo(recipient: string): Promise<Message[]>;
  /** Makes every code for this number too old. */
  expireCodes(phone: string): Promise<unknown>;
  /** Sets times on every session of the person. */
  setSessions(person: Person, times: { createdAt?: Date; lastUsedAt?: Date }): Promise<unknown>;
  /** Makes every used refresh token of the person look used at this time. */
  setUsedTokens(person: Person, usedAt: Date): Promise<unknown>;
  /** Removes the person from one institute, or from all when none is named. */
  removeFromInstitute(person: Person, tenantId?: string): Promise<unknown>;
  /** Adds the person to one more institute and returns its id. */
  addToInstitute(person: Person, role: StaffRole): Promise<string>;
  /** Forgets all counted attempts. */
  resetLimits(): Promise<unknown>;
  /** Everything stored about the person and their codes, as text. */
  stored(person: Person): Promise<string>;
}

// Made up.
const PASSWORD = 'corridor-lamp-72-میز';
const NEW_PASSWORD = 'window-river-38-کتاب';

interface Body {
  status: string;
  method?: string;
  ticket?: string;
  secret?: string;
  uri?: string;
  code?: string;
  requestId?: string;
}

export function loginScenarios(world: World): void {
  beforeEach(async () => {
    await world.resetLimits();
  });

  async function post(path: string, body: object, cookie?: string) {
    const call = request(world.app().getHttpServer())
      .post(`/api/v1/auth/${path}`)
      .set('x-ims-client', 'web')
      .send(body);
    const response = await (cookie ? call.set('cookie', cookie) : call);
    const headers = response.headers as Record<string, string | string[] | undefined>;
    return {
      status: response.status,
      body: response.body as Body,
      // The trusted device cookie. Session cookies are tested in session-scenarios.ts.
      cookie: [headers['set-cookie'] ?? []].flat().find((c) => c.startsWith('__Host-device=')),
      headers,
    };
  }

  const login = (person: Person, password = PASSWORD, cookie?: string) =>
    post('login', { identifier: person.email, password }, cookie);

  const secondFactor = (ticket: string | undefined, code: string, trustDevice = false) =>
    post('login/second-factor', { ticket, code, trustDevice });

  // A step ahead is allowed, so two correct codes can be had without waiting 30 seconds.
  const codeOf = (secret: string, ahead = 0) => totpCode(secret, stepAt(Date.now()) + ahead);

  const lastCode = async (person: Person) => {
    const messages = await world.messagesTo(person.phone);
    return messages.at(-1)!.values['code']!;
  };

  const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

  /** Logs an owner in for the first time, and gives back what a later login needs. */
  async function enrol(role: StaffRole = 'owner') {
    const person = await world.addPerson(role, PASSWORD);
    const first = await login(person);
    const key = await post('totp/setup', { ticket: first.body.ticket });
    const done = await secondFactor(first.body.ticket, codeOf(key.body.secret!), true);
    expect(done.status).toBe(200);
    return { person, secret: key.body.secret!, device: done.cookie!.split(';')[0]! };
  }

  describe('password step', () => {
    it.each(['owner', 'admin', 'accountant'] as const)(
      'asks a new %s to set up an authenticator, and signs nobody in',
      async (role) => {
        const person = await world.addPerson(role, PASSWORD);
        const response = await login(person);

        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({
          status: 'set_up_authenticator',
          method: 'authenticator',
        });
        expect(response.cookie).toBeUndefined();
      },
    );

    it('accepts the phone number in the local form', async () => {
      const person = await world.addPerson('owner', PASSWORD);
      const local = `0${person.phone.slice(3)}`;

      expect((await post('login', { identifier: local, password: PASSWORD })).status).toBe(200);
    });

    it('answers the same for every kind of failure', async () => {
      const staff = await world.addPerson('owner', PASSWORD);
      const parent = await world.addPerson('parent', PASSWORD);
      const nobody = await world.addPerson(null, PASSWORD);
      const noPassword = await world.addPerson('teacher', null);
      const unknown = { ...staff, email: 'unknown-person@example.test' };

      const answers = await Promise.all(
        [
          login(staff, 'not the password'),
          login(unknown),
          login(parent),
          login(nobody),
          login(noPassword),
        ].map(async (call) => {
          const { status, body } = await call;
          return { ...body, requestId: undefined, httpStatus: status };
        }),
      );

      expect(answers[0]).toMatchObject({ httpStatus: 401, code: 'INVALID_LOGIN' });
      for (const answer of answers) expect(answer).toEqual(answers[0]);
    });

    it('refuses fields that are missing or not known', async () => {
      expect((await post('login', { identifier: 'a@example.test' })).status).toBe(400);
      const extra = { identifier: 'a@example.test', password: 'x', role: 'owner' };
      expect((await post('login', extra)).status).toBe(400);
    });
  });

  describe('authenticator app', () => {
    it('cannot be skipped', async () => {
      const person = await world.addPerson('owner', PASSWORD);
      const { ticket } = (await login(person)).body;

      // No ticket, a made-up ticket, a code before any key exists.
      expect((await post('login/second-factor', { code: '123456' })).status).toBe(400);
      expect((await secondFactor('e30.abc', '123456')).body.code).toBe('LOGIN_EXPIRED');
      expect((await secondFactor(ticket, '123456')).body.code).toBe('INVALID_CODE');
    });

    it('signs in only with the right code, and takes each code once', async () => {
      const { person, secret } = await enrol();
      const next = await login(person);
      expect(next.body).toMatchObject({ status: 'second_factor', method: 'authenticator' });

      // The code that set the account up is used.
      expect((await secondFactor(next.body.ticket, codeOf(secret))).status).toBe(401);
      expect((await secondFactor(next.body.ticket, wrong(codeOf(secret, 1)))).status).toBe(401);
      const done = await secondFactor(next.body.ticket, codeOf(secret, 1));
      expect(done.body).toEqual({ status: 'signed_in' });
      // Not asked to trust the device.
      expect(done.cookie).toBeUndefined();
      expect((await secondFactor(next.body.ticket, codeOf(secret, 1))).status).toBe(401);
    });

    it('cannot be replaced with the password alone', async () => {
      const { person } = await enrol();
      const { ticket } = (await login(person)).body;

      const again = await post('totp/setup', { ticket });

      expect(again.status).toBe(409);
      expect(again.body.secret).toBeUndefined();
    });

    it('gives an address for the QR code', async () => {
      const person = await world.addPerson('accountant', PASSWORD);
      const { ticket } = (await login(person)).body;

      const key = await post('totp/setup', { ticket });

      expect(key.body.uri).toContain(`secret=${key.body.secret}`);
    });
  });

  describe('trusted device', () => {
    it('is not asked again, but only for its own account', async () => {
      const { person, device } = await enrol();
      const other = await world.addPerson('owner', PASSWORD);

      expect(device).toMatch(/^__Host-device=/);
      expect((await login(person, PASSWORD, device)).body).toEqual({ status: 'signed_in' });
      expect((await login(other, PASSWORD, device)).body.status).toBe('set_up_authenticator');
      expect((await login(person, 'not the password', device)).status).toBe(401);
      expect((await login(person, PASSWORD, '__Host-device=made-up')).body.status).toBe(
        'second_factor',
      );
    });

    it('is set with a cookie that scripts and other sites cannot use', async () => {
      const person = await world.addPerson('teacher', PASSWORD);
      const { ticket } = (await login(person)).body;

      const done = await secondFactor(ticket, await lastCode(person), true);

      expect(done.cookie).toMatch(
        /^__Host-device=[\w-]{43}; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
      );
    });

    it('from a message code is not enough once an authenticator is required', async () => {
      const person = await world.addPerson('teacher', PASSWORD);
      const { ticket } = (await login(person)).body;
      const done = await secondFactor(ticket, await lastCode(person), true);
      const device = done.cookie!.split(';')[0]!;
      expect((await login(person, PASSWORD, device)).body.status).toBe('signed_in');

      await world.changeRole(person, 'admin');

      expect((await login(person, PASSWORD, device)).body.status).toBe('set_up_authenticator');
    });
  });

  describe('message code of a teacher', () => {
    it('is sent, and signs in once', async () => {
      const person = await world.addPerson('teacher', PASSWORD);
      const response = await login(person);
      expect(response.body).toMatchObject({ status: 'second_factor', method: 'message_code' });
      const code = await lastCode(person);

      expect((await secondFactor(response.body.ticket, wrong(code))).status).toBe(401);
      expect((await secondFactor(response.body.ticket, code)).status).toBe(200);
      expect((await secondFactor(response.body.ticket, code)).status).toBe(401);
    });

    it('stops working when a newer one is sent', async () => {
      const person = await world.addPerson('teacher', PASSWORD);
      const first = await login(person);
      const old = await lastCode(person);
      const second = await login(person);
      const fresh = await lastCode(person);

      if (old !== fresh) {
        expect((await secondFactor(first.body.ticket, old)).status).toBe(401);
      }
      expect((await secondFactor(second.body.ticket, fresh)).status).toBe(200);
    });

    it('cannot set up an authenticator instead', async () => {
      const person = await world.addPerson('teacher', PASSWORD);
      const { ticket } = (await login(person)).body;

      expect((await post('totp/setup', { ticket })).body.code).toBe('LOGIN_EXPIRED');
    });

    it('is stored only as a hash, as is the password', async () => {
      const person = await world.addPerson('teacher', PASSWORD);
      await login(person);
      const code = await lastCode(person);

      const stored = await world.stored(person);

      expect(stored).toContain('$argon2id$');
      expect(stored).not.toContain(PASSWORD);
      expect(stored).not.toMatch(new RegExp(`(?<![0-9a-f])${code}(?![0-9a-f])`));
    });
  });

  describe('limits', () => {
    it('refuses the sixth password try, also a correct one, and only for that account', async () => {
      const person = await world.addPerson('owner', PASSWORD);
      const other = await world.addPerson('owner', PASSWORD);
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        expect((await login(person, 'not the password')).status).toBe(401);
      }

      const refused = await login(person);

      expect(refused.status).toBe(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      expect((await login(other)).status).toBe(200);
    });

    it('counts the email address and the phone number of one person together', async () => {
      const person = await world.addPerson('owner', PASSWORD);
      const attempt = (identifier: string) =>
        post('login', { identifier, password: 'not the password' });
      for (let count = 1; count <= 3; count += 1) await attempt(person.email);
      for (let count = 4; count <= 5; count += 1) {
        expect((await attempt(person.phone)).status).toBe(401);
      }

      expect((await attempt(person.phone)).status).toBe(429);
    });

    it('refuses the sixth try of the code', async () => {
      const person = await world.addPerson('teacher', PASSWORD);
      const { ticket } = (await login(person)).body;
      const code = await lastCode(person);
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        expect((await secondFactor(ticket, wrong(code))).status).toBe(401);
      }

      expect((await secondFactor(ticket, code)).status).toBe(429);
    });

    it('kills the code itself after five wrong tries', async () => {
      const person = await world.addPerson('teacher', PASSWORD);
      const { ticket } = (await login(person)).body;
      const code = await lastCode(person);
      for (let attempt = 1; attempt <= 5; attempt += 1) await secondFactor(ticket, wrong(code));

      // Even when the counter in Redis is lost.
      await world.resetLimits();

      expect((await secondFactor(ticket, code)).status).toBe(401);
    });

    it('limits one address over many accounts', async () => {
      const unknown = (n: number) =>
        post('login', { identifier: `guess-${n}@example.test`, password: 'x' });
      for (let attempt = 1; attempt <= 30; attempt += 1) await unknown(attempt);

      expect((await unknown(31)).status).toBe(429);
    });
  });

  describe('code of a parent or student', () => {
    const ask = (phone: string) => post('otp/request', { phone });
    const verify = (phone: string, code: string) => post('otp/verify', { phone, code });

    const askedCode = async (person: Person) => {
      expect((await ask(person.phone)).status).toBe(202);
      return lastCode(person);
    };

    it.each(['parent', 'student'] as const)('signs a %s in without a password', async (role) => {
      const person = await world.addPerson(role, null);
      const code = await askedCode(person);

      const done = await verify(person.phone, code);

      expect(done.status).toBe(200);
      expect(done.body).toEqual({ status: 'signed_in' });
    });

    it('accepts the number as people type it', async () => {
      const person = await world.addPerson('parent', null);
      const local = `0${person.phone.slice(3, 6)} ${person.phone.slice(6)}`;

      expect((await ask(local)).status).toBe(202);

      expect((await verify(local, await lastCode(person))).status).toBe(200);
    });

    it('answers the same for an unknown number, and for staff, and sends nothing', async () => {
      const teacher = await world.addPerson('teacher', PASSWORD);
      const nobody = await world.addPerson(null, null);

      for (const phone of [teacher.phone, nobody.phone, '+920000000000']) {
        const response = await ask(phone);
        expect(response.status).toBe(202);
        expect(response.body).toEqual({ status: 'accepted' });
      }
      await expect(world.messagesTo(teacher.phone)).resolves.toHaveLength(0);
      await expect(world.messagesTo(nobody.phone)).resolves.toHaveLength(0);
    });

    it('takes a correct code once, and refuses a wrong one', async () => {
      const person = await world.addPerson('parent', null);
      const code = await askedCode(person);

      expect((await verify(person.phone, wrong(code))).body.code).toBe('INVALID_CODE');
      expect((await verify(person.phone, code)).status).toBe(200);
      expect((await verify(person.phone, code)).body.code).toBe('INVALID_CODE');
    });

    it('refuses a code that is too old', async () => {
      const person = await world.addPerson('parent', null);
      const code = await askedCode(person);
      await world.expireCodes(person.phone);

      expect((await verify(person.phone, code)).status).toBe(401);
    });

    it('accepts only the newest code', async () => {
      const person = await world.addPerson('parent', null);
      const old = await askedCode(person);
      const fresh = await askedCode(person);

      if (old !== fresh) expect((await verify(person.phone, old)).status).toBe(401);
      expect((await verify(person.phone, fresh)).status).toBe(200);
    });

    it('lets one of two requests with the same code at the same moment in', async () => {
      const person = await world.addPerson('parent', null);
      const code = await askedCode(person);

      const both = await Promise.all([verify(person.phone, code), verify(person.phone, code)]);

      expect(both.map(({ status }) => status).sort()).toEqual([200, 401]);
    });

    it('does not take a code meant for the second step of a teacher', async () => {
      const teacher = await world.addPerson('teacher', PASSWORD);
      await login(teacher);

      expect((await verify(teacher.phone, await lastCode(teacher))).status).toBe(401);
    });

    it('sends no fourth code, for a known and an unknown number alike', async () => {
      const person = await world.addPerson('parent', null);
      for (const phone of [person.phone, '+920000000001']) {
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          expect((await ask(phone)).status).toBe(202);
        }
        const refused = await ask(phone);
        expect(refused.status).toBe(429);
        expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      }
      await expect(world.messagesTo(person.phone)).resolves.toHaveLength(3);
    });

    it('kills the code after five wrong tries', async () => {
      const person = await world.addPerson('parent', null);
      const code = await askedCode(person);
      for (let attempt = 1; attempt <= 5; attempt += 1) await verify(person.phone, wrong(code));
      expect((await verify(person.phone, code)).status).toBe(429);

      // Even when the counter in Redis is lost.
      await world.resetLimits();

      expect((await verify(person.phone, code)).status).toBe(401);
    });

    it('limits one address over many numbers', async () => {
      const numbered = (n: number) => ask(`+9200099${String(n).padStart(5, '0')}`);
      for (let attempt = 1; attempt <= 30; attempt += 1) await numbered(attempt);

      expect((await numbered(31)).status).toBe(429);
    });

    it('stores the code only as a hash', async () => {
      const person = await world.addPerson('parent', null);
      const code = await askedCode(person);

      const stored = await world.stored(person);

      expect(stored).toContain('codeHash');
      expect(stored).not.toMatch(new RegExp(`(?<![0-9a-f])${code}(?![0-9a-f])`));
    });
  });

  describe('password reset', () => {
    const forgot = (identifier: string) => post('password/forgot', { identifier });
    const reset = (token: string, password: string) => post('password/reset', { token, password });

    const tokenFor = async (person: Person) => {
      await forgot(person.email);
      const messages = await world.messagesTo(person.phone);
      const last = messages.at(-1)!;
      expect(last.template).toBe('password_reset');
      return last.values['link']!.split('#')[1]!;
    };

    it('answers the same whether or not there is an account', async () => {
      const staff = await world.addPerson('owner', PASSWORD);
      const parent = await world.addPerson('parent', PASSWORD);

      for (const identifier of [staff.email, parent.email, 'nobody@example.test']) {
        const response = await forgot(identifier);
        expect(response.status).toBe(202);
        expect(response.body).toEqual({ status: 'accepted' });
      }
      await expect(world.messagesTo(staff.phone)).resolves.toHaveLength(1);
      await expect(world.messagesTo(parent.phone)).resolves.toHaveLength(0);
    });

    it('sends at most three links in the time window', async () => {
      const person = await world.addPerson('owner', PASSWORD);
      for (let attempt = 1; attempt <= 3; attempt += 1) await forgot(person.email);

      expect((await forgot(person.email)).status).toBe(429);
      await expect(world.messagesTo(person.phone)).resolves.toHaveLength(3);
    });

    it('works once, ends older logins and keeps the second step', async () => {
      const { person, device } = await enrol();
      const halfway = await login(person);
      const token = await tokenFor(person);

      // A weak password is refused and does not use up the link.
      expect((await reset(token, 'password')).body.code).toBe('WEAK_PASSWORD');
      expect((await reset(token, NEW_PASSWORD)).body).toEqual({ status: 'password_changed' });
      expect((await reset(token, 'another-good-one-51')).body.code).toBe('INVALID_RESET_LINK');

      expect((await login(person, PASSWORD)).status).toBe(401);
      // The trusted device is forgotten, and the authenticator is still asked for.
      const after = await login(person, NEW_PASSWORD, device);
      expect(after.body).toMatchObject({ status: 'second_factor', method: 'authenticator' });
      // A login that was halfway with the old password must start again.
      expect((await secondFactor(halfway.body.ticket, '123456')).body.code).toBe('LOGIN_EXPIRED');
    });

    it('accepts only the newest link', async () => {
      const person = await world.addPerson('owner', PASSWORD);
      const old = await tokenFor(person);
      const fresh = await tokenFor(person);

      expect((await reset(old, NEW_PASSWORD)).status).toBe(400);
      expect((await reset(fresh, NEW_PASSWORD)).status).toBe(200);
      expect((await reset('made-up-token', NEW_PASSWORD)).status).toBe(400);
    });
  });
}
