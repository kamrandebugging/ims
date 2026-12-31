import { newPhone } from './phone.js';
import { DEFAULT_SETTINGS, INSTITUTE_TYPES } from '@ims/contracts';
import type {
  AcademicSession,
  AcademicSessionList,
  Branch,
  BranchList,
  Institute,
  Me,
  SignedUp,
  UploadLink,
} from '@ims/contracts';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { SessionService } from '../session/session.service.js';
import { jpeg, png } from './images.js';
import type { Person, StaffRole } from './login-scenarios.js';
import { signupClient, type SignupWorld } from './signup-scenarios.js';

export interface AuditRow {
  actorUserId: string | null;
  action: string;
  recordId: string;
  oldValue: unknown;
  newValue: unknown;
}

export interface InstituteWorld extends SignupWorld {
  /** A new person in an institute that exists, with every branch or only some. */
  addMember(tenantId: string, role: StaffRole, branches: 'all' | string[]): Promise<Person>;
  /** What a browser does with a storage link. */
  atStorage(
    method: 'GET' | 'PUT',
    link: string,
    content?: Buffer,
    contentType?: string,
  ): Promise<{ status: number; content?: Buffer; contentType?: string }>;
  /** The audit log of one institute, oldest first. */
  auditRows(tenantId: string): Promise<AuditRow[]>;
}

/** Calls the API as people of institutes that were made by signing up. */
export function instituteClient(world: InstituteWorld) {
  const { post, get, form, codeFor, cookieOf } = signupClient(world);
  const send =
    (method: 'patch' | 'put' | 'delete') => (path: string, body: object, cookie: string) =>
      request(world.app().getHttpServer())
        [method](`/api/v1/${path}`)
        .set('x-ims-client', 'web')
        .set('cookie', cookie)
        .send(body);
  const [patch, put, remove] = [send('patch'), send('put'), send('delete')];

  async function owner(type = 'academy') {
    const phone = newPhone();
    const created = await post('signup', form(phone, await codeFor(phone), type));
    const { institute, branch } = created.body as unknown as SignedUp;
    return {
      id: institute.id,
      name: institute.name,
      slug: institute.slug,
      branchId: branch.id,
      phone,
      cookie: await cookieOf(phone),
    };
  }

  async function member(tenantId: string, role: StaffRole, branches: 'all' | string[]) {
    const { id } = await world.addMember(tenantId, role, branches);
    // Parents have no password.
    const method = role === 'parent' ? 'code' : 'password';
    const { access } = await world.app().get(SessionService).start(id, method);
    return `__Host-access=${access}`;
  }

  return { post, get, patch, put, remove, owner, member, cookieOf };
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

export function logoScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { post, get, patch, owner, member } = instituteClient(world);

  const ask = async (cookie: string, sizeBytes: number, contentType = 'image/png') => {
    const body = { purpose: 'logo', contentType, sizeBytes };
    const answer = await post('files/upload-url', body, cookie);
    expect(answer.status).toBe(201);
    return answer.body as unknown as UploadLink;
  };
  /** The whole way of a picture: link, upload, check. */
  const send = async (cookie: string, content: Buffer, contentType = 'image/png') => {
    const { fileId, upload } = await ask(cookie, content.length, contentType);
    const sent = await world.atStorage('PUT', upload.url, content, upload.headers['content-type']);
    expect(sent.status).toBe(200);
    return { fileId, upload, answer: await post(`files/${fileId}/complete`, {}, cookie) };
  };
  const institute = async (cookie: string) => (await get('institute', cookie)).body as Institute;

  describe('the logo', () => {
    it.each([
      ['PNG', 'image/png', png(120, 60)],
      ['JPEG', 'image/jpeg', jpeg(300, 200)],
    ])('of an institute can be a %s, and everyone in it gets a link', async (_, type, picture) => {
      const { id, cookie } = await owner();
      expect(await institute(cookie)).toMatchObject({ id, logoUrl: null });

      const { fileId, answer } = await send(cookie, picture, type);
      expect(answer).toEqual({
        status: 200,
        body: {
          id: fileId,
          purpose: 'logo',
          contentType: type,
          sizeBytes: picture.length,
          status: 'ready',
        },
      });
      const changed = await patch('institute', { logoFileId: fileId }, cookie);
      expect(changed.status).toBe(200);

      const teacher = await member(id, 'teacher', []);
      const { logoUrl } = (await get('me', teacher)).body as Me;
      const shown = await world.atStorage('GET', logoUrl!);
      expect(shown).toMatchObject({ status: 200, contentType: type });
      expect(shown.content!.equals(picture)).toBe(true);

      const log = (await world.auditRows(id)).map(({ action }) => action);
      expect(log).toEqual(['institute.create', 'file.upload', 'institute.update']);

      expect((await patch('institute', { logoFileId: null }, cookie)).body).toMatchObject({
        logoUrl: null,
      });
    });

    it('cannot be larger than allowed, or than its link says', async () => {
      const { cookie } = await owner();
      const body = { purpose: 'logo', contentType: 'image/png', sizeBytes: 1024 * 1024 + 1 };
      expect((await post('files/upload-url', body, cookie)).status).toBe(400);

      const picture = png(50, 50);
      const { fileId, upload } = await ask(cookie, picture.length);
      const larger = Buffer.concat([picture, Buffer.alloc(5000)]);
      const refused = await world.atStorage('PUT', upload.url, larger, 'image/png');
      expect(refused.status).toBe(403);
      expect((await world.atStorage('PUT', upload.url, picture, 'text/html')).status).toBe(403);
      expect(await post(`files/${fileId}/complete`, {}, cookie)).toMatchObject({
        status: 409,
        body: { code: 'FILE_NOT_UPLOADED' },
      });
    });

    it.each([
      ['a page that is called a picture', Buffer.from('<script>alert(1)</script>'.padEnd(99))],
      ['a JPEG that is called a PNG', jpeg(20, 20)],
      ['a picture that would need too much memory', png(4001, 10)],
    ])('is refused when it is %s', async (_, content) => {
      const { id, cookie } = await owner();
      const { fileId, answer } = await send(cookie, content);
      expect(answer).toMatchObject({ status: 422, body: { code: 'FILE_REFUSED' } });
      expect((await post(`files/${fileId}/complete`, {}, cookie)).status).toBe(422);
      expect((await patch('institute', { logoFileId: fileId }, cookie)).status).toBe(404);
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'file.upload',
        newValue: { status: 'refused' },
      });
    });

    it('stays as it was checked when the link is used again', async () => {
      const { cookie } = await owner();
      const picture = png(40, 40);
      const { fileId, upload } = await send(cookie, picture);
      const page = Buffer.from('<html>not a picture</html>'.padEnd(picture.length));
      expect(page.length).toBe(picture.length);
      await world.atStorage('PUT', upload.url, page, 'image/png');

      expect((await post(`files/${fileId}/complete`, {}, cookie)).status).toBe(200);
      const changed = await patch('institute', { logoFileId: fileId }, cookie);
      const shown = await world.atStorage('GET', (changed.body as Institute).logoUrl!);
      expect(shown.content!.equals(picture)).toBe(true);
    });

    it('of another institute, or not checked yet, cannot be used', async () => {
      const [one, two] = [await owner(), await owner()];
      const { fileId } = await send(one.cookie, png(30, 30));
      expect((await patch('institute', { logoFileId: fileId }, two.cookie)).status).toBe(404);
      expect((await post(`files/${fileId}/complete`, {}, two.cookie)).status).toBe(404);

      const pending = await ask(one.cookie, 10);
      const early = await patch('institute', { logoFileId: pending.fileId }, one.cookie);
      expect(early.status).toBe(404);
      expect((await institute(one.cookie)).logoUrl).toBeNull();
    });

    it('is changed only by someone who manages the whole institute', async () => {
      const { id, branchId } = await owner();
      const body = { purpose: 'logo', contentType: 'image/png', sizeBytes: 10 };
      const some = await member(id, 'admin', [branchId]);
      for (const cookie of [some, await member(id, 'accountant', 'all')]) {
        expect((await post('files/upload-url', body, cookie)).status).toBe(403);
        expect((await post(`files/${randomUUID()}/complete`, {}, cookie)).status).toBe(403);
        expect((await patch('institute', { name: 'Mine' }, cookie)).status).toBe(403);
      }
      // An admin of some branches can still read it.
      expect((await get('institute', some)).status).toBe(200);
    });
  });

  describe('the institute', () => {
    it('has a new name after a change, with both names in the audit log', async () => {
      const { id, name, cookie } = await owner('school');
      const changed = await patch('institute', { name: 'City School' }, cookie);
      expect(changed.body).toMatchObject({ id, name: 'City School', type: 'school' });
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'institute.update',
        oldValue: { name },
        newValue: { name: 'City School' },
      });
      expect((await get('me', cookie)).body).toMatchObject({ institute: { id } });
    });

    it.each([[{}], [{ type: 'college' }], [{ slug: 'other' }], [{ name: '' }]])(
      'does not accept %j',
      async (body) => {
        expect((await patch('institute', body, (await owner()).cookie)).status).toBe(400);
      },
    );
  });
}

export function academicSessionScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { post, get, patch, owner, member } = instituteClient(world);
  const PATH = 'academic-sessions';
  const YEAR = { name: '2027-28', startDate: '2027-04-01', endDate: '2028-03-31' };
  const NEXT = { name: '2028-29', startDate: '2028-04-01', endDate: '2029-03-31' };

  const add = async (cookie: string, body: object) => {
    const answer = await post(PATH, body, cookie);
    expect(answer.status).toBe(201);
    return answer.body as unknown as AcademicSession;
  };
  const current = async (cookie: string) => {
    const { data } = (await get(PATH, cookie)).body as AcademicSessionList;
    return data.map(({ name, isCurrent }) => `${name}${isCurrent ? ' current' : ''}`);
  };

  describe('academic sessions', () => {
    it('start with a current one, and another can become current later', async () => {
      const { id, cookie } = await owner();
      const first = await add(cookie, YEAR);
      expect(first).toEqual({ id: first.id, ...YEAR, isCurrent: true });
      const second = await add(cookie, NEXT);
      expect(second.isCurrent).toBe(false);
      expect(await current(cookie)).toEqual(['2027-28 current', '2028-29']);

      const changed = await patch(`${PATH}/${second.id}`, { isCurrent: true }, cookie);
      expect(changed.body).toEqual({ ...second, isCurrent: true });
      // The old one keeps its id and dates, so what points to it stays right.
      const { data } = (await get(PATH, cookie)).body as AcademicSessionList;
      expect(data[0]).toEqual({ ...first, isCurrent: false });

      const log = (await world.auditRows(id)).slice(-2);
      expect(log).toMatchObject([
        { recordId: first.id, newValue: { isCurrent: false } },
        { recordId: second.id, newValue: { isCurrent: true } },
      ]);
    });

    it('can be made current when they are added', async () => {
      const { cookie } = await owner();
      await add(cookie, YEAR);
      await add(cookie, { ...NEXT, isCurrent: true });
      expect(await current(cookie)).toEqual(['2027-28', '2028-29 current']);
      const page = await get(`${PATH}?limit=1`, cookie);
      expect(page.body).toMatchObject({ data: [{ name: '2027-28' }], page: { hasMore: true } });
    });

    it('share no day and no name', async () => {
      const { cookie } = await owner();
      const first = await add(cookie, YEAR);
      const second = await add(cookie, NEXT);
      const summer = { name: 'Summer', startDate: '2028-03-31', endDate: '2028-04-30' };
      const codes = [
        await post(PATH, summer, cookie),
        await patch(`${PATH}/${second.id}`, { startDate: '2028-03-01' }, cookie),
        await post(PATH, { ...NEXT, name: '2027-28' }, cookie),
        await patch(`${PATH}/${first.id}`, { endDate: '2027-04-01' }, cookie),
        await post(PATH, { name: 'Back', startDate: '2031-04-01', endDate: '2030-04-01' }, cookie),
      ].map(({ body }) => (body as { code: string }).code);
      expect(codes).toEqual([
        'SESSION_OVERLAPS',
        'SESSION_OVERLAPS',
        'SESSION_EXISTS',
        'SESSION_DATES',
        'SESSION_DATES',
      ]);
      // Its own old dates are no obstacle.
      const longer = await patch(`${PATH}/${second.id}`, { endDate: '2029-04-30' }, cookie);
      expect(longer.body).toMatchObject({ endDate: '2029-04-30' });
    });

    it('stay one current session when two are chosen at once', async () => {
      const { cookie } = await owner();
      await add(cookie, YEAR);
      const second = await add(cookie, NEXT);
      const third = await add(cookie, {
        name: 'Last',
        startDate: '2030-01-01',
        endDate: '2030-12-31',
      });
      const answers = await Promise.all(
        [second, third].map(({ id }) => patch(`${PATH}/${id}`, { isCurrent: true }, cookie)),
      );
      expect(answers.map(({ status }) => status)).toEqual([200, 200]);
      const marked = (await current(cookie)).filter((name) => name.endsWith('current'));
      expect(marked).toHaveLength(1);
    });

    it('belong to one institute and are managed by its owner and full admins', async () => {
      const [one, two] = [await owner(), await owner()];
      const { id } = await add(one.cookie, YEAR);
      await add(two.cookie, YEAR);
      expect((await patch(`${PATH}/${id}`, { name: 'Mine' }, two.cookie)).status).toBe(404);

      const some = await member(one.id, 'admin', [one.branchId]);
      expect((await get(PATH, some)).status).toBe(200);
      expect((await post(PATH, NEXT, some)).status).toBe(403);
      expect((await patch(`${PATH}/${id}`, { name: 'Mine' }, some)).status).toBe(403);
      const teacher = await member(one.id, 'teacher', 'all');
      expect((await get(PATH, teacher)).status).toBe(403);
      await add(await member(one.id, 'admin', 'all'), NEXT);
    });

    it.each([
      ['a day that does not exist', { ...YEAR, startDate: '2027-02-30' }],
      ['no end', { name: '2027-28', startDate: '2027-04-01' }],
      ['another institute', { ...YEAR, tenantId: randomUUID() }],
    ])('refuse %s', async (_, body) => {
      const { cookie } = await owner();
      expect((await post(PATH, body, cookie)).status).toBe(400);
      expect((await patch(`${PATH}/${randomUUID()}`, { isCurrent: false }, cookie)).status).toBe(
        400,
      );
    });
  });
}

export function feeSettingScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { get, patch, owner, member } = instituteClient(world);
  /** Approved by the owner on 28 December 2026. Written out, so a change here is noticed. */
  const APPROVED = {
    invoiceDay: 1,
    dueDay: 10,
    graceDays: 5,
    lateFeePaisa: null,
    fullFeeUntilDay: 15,
    lateJoinPercent: 50,
    paymentOrder: 'oldest_first',
    applyAdvance: true,
    // Not about fees, but changed in the same place.
    studentNoPrefix: 'A',
    collectIdentity: false,
  };
  const settingsOf = async (cookie: string) =>
    ((await get('institute', cookie)).body as Institute).settings;

  describe('fee settings', () => {
    it.each(INSTITUTE_TYPES)('of a new %s are the approved ones', async (type) => {
      const { cookie } = await owner(type);
      const { grouping, feeBasis, attendanceMode, examStyle, ...fees } = await settingsOf(cookie);
      expect(fees).toEqual(APPROVED);
      expect(DEFAULT_SETTINGS[type]).toMatchObject({
        grouping,
        feeBasis,
        attendanceMode,
        examStyle,
      });
    });

    it('change one by one, for one institute, and every change is recorded', async () => {
      const [one, two] = [await owner(), await owner()];
      const late = { settings: { lateFeePaisa: 20_000 } };
      const changed = await patch('institute', late, one.cookie);
      expect((changed.body as Institute).settings).toMatchObject({
        ...APPROVED,
        lateFeePaisa: 20_000,
      });
      const days = { settings: { invoiceDay: 5, dueDay: 5, graceDays: 0 } };
      expect((await patch('institute', days, one.cookie)).status).toBe(200);
      // The same values again are no change, so they leave no entry.
      expect((await patch('institute', days, one.cookie)).status).toBe(200);
      const off = await patch('institute', { settings: { lateFeePaisa: null } }, one.cookie);
      expect((off.body as Institute).settings).toMatchObject({ lateFeePaisa: null, dueDay: 5 });

      const log = (await world.auditRows(one.id)).slice(1);
      expect(log.map(({ oldValue, newValue }) => [oldValue, newValue])).toEqual([
        [{ lateFeePaisa: null }, { lateFeePaisa: 20_000 }],
        [
          { invoiceDay: 1, dueDay: 10, graceDays: 5 },
          { invoiceDay: 5, dueDay: 5, graceDays: 0 },
        ],
        [{ lateFeePaisa: 20_000 }, { lateFeePaisa: null }],
      ]);
      expect(await settingsOf(two.cookie)).toMatchObject(APPROVED);
    });

    it('keep the due day after the invoice day, also when only one is sent', async () => {
      const { cookie } = await owner();
      for (const settings of [{ invoiceDay: 11 }, { invoiceDay: 9, dueDay: 8 }]) {
        expect((await patch('institute', { settings }, cookie)).body).toMatchObject({
          status: 422,
          code: 'DUE_BEFORE_INVOICE',
        });
      }
      expect(await settingsOf(cookie)).toMatchObject(APPROVED);
    });

    it('are changed only by someone who manages the whole institute', async () => {
      const { id, branchId } = await owner();
      const body = { settings: { graceDays: 7 } };
      for (const cookie of [
        await member(id, 'admin', [branchId]),
        await member(id, 'accountant', 'all'),
      ]) {
        expect((await patch('institute', body, cookie)).status).toBe(403);
      }
      expect((await patch('institute', body, await member(id, 'admin', 'all'))).status).toBe(200);
    });

    it.each([
      [{}],
      [{ invoiceDay: 29 }],
      [{ graceDays: -1 }],
      [{ lateFeePaisa: 0 }],
      [{ lateFeePaisa: 150.5 }],
      [{ lateFeePaisa: 10_000_001 }],
      [{ lateJoinPercent: 101 }],
      [{ paymentOrder: 'newest_first' }],
      [{ studentNoPrefix: 'a-1' }],
      [{ grouping: 'class_section' }],
    ])('refuse %j', async (settings) => {
      expect((await patch('institute', { settings }, (await owner()).cookie)).status).toBe(400);
    });
  });
}
