import { newPhone } from './phone.js';
import type {
  Application,
  ApplicationList,
  ApplicationReceived,
  ApprovedApplication,
  PublicForm,
  UploadLink,
} from '@ims/contracts';
import { PrismaClient, type Prisma, withInstitute } from '@ims/db';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { pdf, png } from './images.js';
import { instituteClient, type InstituteWorld } from './institute-scenarios.js';

// Never a real number: nothing in Pakistan starts with +920.
// Made up. No real number starts with 00000.
export const IDENTITY = '00000-7654321-8';

export const form = (branchId: string, more: object = {}) => ({
  branchId,
  course: 'Class 5',
  student: { name: 'Ayesha Test', dateOfBirth: '2016-05-04', gender: 'female' },
  guardian: { name: 'Parent Test', relation: 'mother', phone: newPhone() },
  consent: { version: '2026-12-31', language: 'en', accepted: true, whatsapp: false },
  ...more,
});

/** Calls the API as a parent with the public form, and as the office. */
export function admissionClient(world: InstituteWorld) {
  const client = instituteClient(world);
  const apply = (slug: string, body: object) => client.post(`public/${slug}/applications`, body);
  const inDatabase = <T>(tenantId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) =>
    withInstitute(world.app().get(PrismaClient), tenantId, work);
  const stored = (tenantId: string) =>
    inDatabase(tenantId, (tx) =>
      tx.application.findMany({ where: { tenantId }, orderBy: { id: 'asc' } }),
    );
  /** Uploads as a browser does. */
  async function upload(slug: string, content: Buffer, contentType: string) {
    const asked = await client.post(`public/${slug}/documents/upload-url`, {
      contentType,
      sizeBytes: content.length,
    });
    expect({ status: asked.status, body: asked.body }).toMatchObject({ status: 201 });
    const { fileId, upload } = asked.body as unknown as UploadLink;
    const { status } = await world.atStorage('PUT', upload.url, content, contentType);
    expect(status).toBe(200);
    const done = await client.post(`public/${slug}/documents/${fileId}/complete`, {});
    return { fileId, link: upload.url, done };
  }
  /** Entered by the office, with a signed paper form. */
  const enter = async (cookie: string, branchId: string, more: object = {}) => {
    const { consent, ...rest } = form(branchId, more);
    const body = { ...rest, consent: { ...consent, method: 'paper' } };
    const answer = await client.post('applications', body, cookie);
    return { status: answer.status, body: answer.body as unknown as Application };
  };
  const approve = async (cookie: string, id: string, body: object = {}) => {
    const answer = await client.post(`applications/${id}/approve`, body, cookie);
    return { status: answer.status, body: answer.body as unknown as ApprovedApplication };
  };
  const reject = (cookie: string, id: string, reason = 'No free place') =>
    client.post(`applications/${id}/reject`, { reason }, cookie);
  const reopen = (cookie: string, id: string, reason = 'A place is free now') =>
    client.post(`applications/${id}/reopen`, { reason }, cookie);
  const people = (tenantId: string) =>
    inDatabase(tenantId, async (tx) => {
      const page = { where: { tenantId }, orderBy: { id: 'asc' as const } };
      return {
        students: await tx.student.findMany(page),
        guardians: await tx.guardian.findMany(page),
        links: await tx.studentGuardian.findMany({ where: { tenantId } }),
      };
    });
  /** An owner whose institute needs the B-Form or CNIC number. */
  const collector = async () => {
    const boss = await client.owner();
    await client.patch('institute', { settings: { collectIdentity: true } }, boss.cookie);
    return boss;
  };
  return {
    ...client,
    collector,
    apply,
    enter,
    approve,
    reject,
    reopen,
    people,
    inDatabase,
    stored,
    upload,
  };
}

export function publicFormScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { apply, owner, post, patch, stored, inDatabase, collector } = admissionClient(world);

  describe('the public admission form', () => {
    it('saves an application for the institute of the address, and tells nothing back', async () => {
      const [one, two] = [await collector(), await owner()];
      const student = { name: 'Ayesha Test', dateOfBirth: '2016-05-04', identityNumber: IDENTITY };
      const body = form(one.branchId, {
        student,
        guardian: {
          name: 'Parent Test',
          relation: 'father',
          phone: '0009 1234567',
          email: 'Parent@Example.test',
        },
        address: '12 Test Road',
      });
      const answer = await apply(one.slug, body);
      expect(answer.status).toBe(201);
      const { reference } = answer.body as unknown as ApplicationReceived;
      expect(answer.body).toEqual({ status: 'received', reference });
      expect(reference).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);

      const [row] = await stored(one.id);
      expect(row).toMatchObject({
        reference,
        status: 'new',
        source: 'online',
        branchId: one.branchId,
        course: 'Class 5',
        studentName: 'Ayesha Test',
        guardianPhone: '+920091234567',
        guardianEmail: 'parent@example.test',
        identityLast4: '3218',
      });
      expect(JSON.stringify(row)).not.toContain('7654321');
      expect(await stored(two.id)).toEqual([]);
    });

    it('is not found for an unknown or closed institute, or without admissions', async () => {
      const [one, two] = [await owner(), await owner()];
      expect((await apply('no-such-institute', form(one.branchId))).status).toBe(404);
      await world.setFeature(one.id, 'admissions', false);
      expect((await apply(one.slug, form(one.branchId))).status).toBe(404);
      await inDatabase(two.id, (tx) =>
        tx.tenant.update({ where: { id: two.id }, data: { status: 'suspended' } }),
      );
      expect((await apply(two.slug, form(two.branchId))).status).toBe(404);
      expect([await stored(one.id), await stored(two.id)]).toEqual([[], []]);
    });

    it('takes only an open branch of the same institute', async () => {
      const [one, two] = [await owner(), await owner()];
      expect((await apply(one.slug, form(two.branchId))).status).toBe(404);
      const { body } = await post('branches', { name: 'Closed' }, one.cookie);
      const id = body['id'] as string;
      await patch(`branches/${id}`, { status: 'inactive' }, one.cookie);
      expect((await apply(one.slug, form(id))).status).toBe(404);
      expect(await stored(one.id)).toEqual([]);
    });

    it('refuses what is not a complete form', async () => {
      const { slug, branchId, id } = await owner();
      const good = form(branchId);
      const wrong = [
        { ...good, consent: undefined },
        { ...good, consent: { ...good.consent, accepted: false } },
        { ...good, student: { ...good.student, dateOfBirth: '2099-01-01' } },
        { ...good, student: { ...good.student, identityNumber: '1234' } },
        { ...good, guardian: { ...good.guardian, relation: 'uncle' } },
        { ...good, guardian: { ...good.guardian, phone: '+1 202 555 0100' } },
        { ...good, tenantId: id },
        { ...good, status: 'approved' },
      ];
      for (const body of wrong) {
        await world.resetLimits();
        expect((await apply(slug, body)).status).toBe(400);
      }
      expect(await stored(id)).toEqual([]);
    });
  });
}

export function documentScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { apply, owner, member, post, get, stored, upload, inDatabase } = admissionClient(world);
  const PDF = 'application/pdf';

  describe('the documents of an application', () => {
    it('are uploaded without a login, and only the office can open them', async () => {
      const { id, slug, branchId, cookie } = await owner();
      const [photo, paper] = [png(40, 50), pdf()];
      const first = await upload(slug, photo, 'image/png');
      const second = await upload(slug, paper, PDF);
      expect(first.done.body).toMatchObject({ status: 'ready', purpose: 'application_document' });
      // The answer has no link to look at the file.
      expect(JSON.stringify(first.done.body)).not.toContain('http');

      const documents = [
        { fileId: first.fileId, kind: 'photo' },
        { fileId: second.fileId, kind: 'birth_certificate' },
      ];
      expect((await apply(slug, form(branchId, { documents }))).status).toBe(201);
      const [row] = await stored(id);
      const seen = (await get(`applications/${row!.id}`, cookie)).body as Application;
      expect(seen).toMatchObject({
        reference: row!.reference,
        student: { name: 'Ayesha Test', dateOfBirth: '2016-05-04', identityLast4: null },
        documents: [
          { kind: 'photo', contentType: 'image/png' },
          { kind: 'birth_certificate', contentType: PDF },
        ],
      });
      const opened = await world.atStorage('GET', seen.documents[1]!.url);
      expect(opened).toMatchObject({ status: 200, contentType: PDF });
      expect(opened.content!.equals(paper)).toBe(true);

      expect((await get(`applications/${row!.id}`, '')).status).toBe(401);
      expect(
        (await get(`applications/${row!.id}`, await member(id, 'teacher', 'all'))).status,
      ).toBe(403);
      expect((await get(`applications/${row!.id}`, (await owner()).cookie)).status).toBe(404);
    });

    it('belong to one application, of the same institute', async () => {
      const [one, two] = [await owner(), await owner()];
      const { fileId } = await upload(one.slug, pdf(), PDF);
      const documents = [{ fileId, kind: 'other' }];
      const refused = { status: 422, code: 'DOCUMENT_NOT_READY' };
      expect((await apply(two.slug, form(two.branchId, { documents }))).body).toMatchObject(
        refused,
      );
      expect((await apply(one.slug, form(one.branchId, { documents }))).status).toBe(201);
      expect((await apply(one.slug, form(one.branchId, { documents }))).body).toMatchObject(
        refused,
      );
      expect([(await stored(one.id)).length, (await stored(two.id)).length]).toEqual([1, 0]);
      // Used now, so the form has nothing more to say about it.
      expect((await post(`public/${one.slug}/documents/${fileId}/complete`, {})).status).toBe(404);
    });

    it('are refused when they are something else, and then cannot be used', async () => {
      const { slug, branchId } = await owner();
      const page = Buffer.from('<html>not a document</html>');
      const { fileId, done } = await upload(slug, page, PDF);
      expect(done.body).toMatchObject({ status: 422, code: 'FILE_REFUSED' });
      const documents = [{ fileId, kind: 'other' }];
      expect((await apply(slug, form(branchId, { documents }))).status).toBe(422);
    });

    it('are limited in kind, size and number', async () => {
      const { slug, branchId } = await owner();
      const ask = (contentType: string, sizeBytes: number) =>
        post(`public/${slug}/documents/upload-url`, { contentType, sizeBytes });
      expect((await ask('image/svg+xml', 100)).status).toBe(400);
      expect((await ask(PDF, 5 * 1024 * 1024 + 1)).status).toBe(400);
      expect((await ask(PDF, 5 * 1024 * 1024)).status).toBe(201);
      const documents = Array.from({ length: 6 }, () => ({ fileId: randomUUID(), kind: 'other' }));
      expect((await apply(slug, form(branchId, { documents }))).status).toBe(400);

      for (let asked = 1; asked < 30; asked += 1) await ask(PDF, 10);
      expect((await ask(PDF, 10)).status).toBe(429);
    });

    it('of a form that is never sent are planned for removal', async () => {
      const { id, slug } = await owner();
      const { fileId } = await upload(slug, pdf(), PDF);
      const events = await inDatabase(id, (tx) =>
        tx.outboxEvent.findMany({ where: { tenantId: id, queue: 'documents' } }),
      );
      expect(events).toMatchObject([{ type: 'file.remove_if_unused', payload: { fileId } }]);
    });
  });
}

export function consentScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { apply, owner, post, patch, get, stored } = admissionClient(world);
  const read = async (slug: string, query = '') =>
    (await get(`public/${slug}/application-form${query}`, '')).body as PublicForm;

  describe('the consent of a parent', () => {
    it('is shown in the chosen language, with the open branches', async () => {
      const { slug, name, branchId, cookie } = await owner('school');
      const { body } = await post('branches', { name: 'Closed' }, cookie);
      await patch(`branches/${body['id'] as string}`, { status: 'inactive' }, cookie);

      const english = await read(slug);
      expect(english).toMatchObject({
        institute: { name, type: 'school', logoUrl: null },
        branches: [{ id: branchId, name: 'Main branch', city: 'Lahore' }],
        consent: { version: '2026-12-31', language: 'en' },
      });
      expect(english.consent.admission).toContain('legal guardian');
      expect((await read(slug, '?language=ur')).consent.admission).toContain('سرپرست');
      expect((await read(slug, '?language=ur-Latn')).consent.whatsapp).toContain('paighamat');
      expect((await get(`public/${slug}/application-form?language=fr`, '')).status).toBe(400);
      expect((await get('public/no-such-institute/application-form', '')).status).toBe(404);
    });

    it('is kept with the exact text, and WhatsApp is a separate choice', async () => {
      const { id, slug, branchId, cookie } = await owner();
      const consent = { version: '2026-12-31', language: 'ur', accepted: true };
      for (const whatsapp of [true, false]) {
        const body = form(branchId, { consent: { ...consent, whatsapp } });
        expect((await apply(slug, body)).status).toBe(201);
      }
      const shown = (await read(slug, '?language=ur')).consent;
      const seen = await Promise.all(
        (await stored(id)).map(async (row) => {
          return (await get(`applications/${row.id}`, cookie)).body as Application;
        }),
      );
      expect(seen.map((application) => application.consent.whatsapp.accepted)).toEqual([
        true,
        false,
      ]);
      for (const application of seen) {
        expect(application.guardian).toMatchObject({ name: 'Parent Test', relation: 'mother' });
        expect(application.consent).toMatchObject({
          version: shown.version,
          language: 'ur',
          text: shown.admission,
          whatsapp: { text: shown.whatsapp },
        });
        const age = Date.now() - Date.parse(application.consent.acceptedAt);
        expect(age).toBeLessThan(60_000);
      }
    });

    it('is needed, for the text that is current', async () => {
      const { id, slug, branchId } = await owner();
      const old = form(branchId, {
        consent: { version: '2020-01-01', language: 'en', accepted: true, whatsapp: true },
      });
      expect((await apply(slug, old)).body).toMatchObject({
        status: 409,
        code: 'CONSENT_OUTDATED',
      });
      expect(await stored(id)).toEqual([]);
    });
  });
}

export function repeatedFormScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { apply, owner, upload, stored } = admissionClient(world);

  describe('a form that is sent again', () => {
    it('by a double tap makes one application, with its documents', async () => {
      const { id, slug, branchId } = await owner();
      const { fileId } = await upload(slug, pdf(), 'application/pdf');
      const body = form(branchId, { documents: [{ fileId, kind: 'photo' }] });
      const answers = await Promise.all([apply(slug, body), apply(slug, body), apply(slug, body)]);
      expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);
      expect(new Set(answers.map((answer) => answer.body['reference'])).size).toBe(1);
      expect(await stored(id)).toHaveLength(1);
    });

    it('for another child, or by another institute, is a new application', async () => {
      const [one, two] = [await owner(), await owner()];
      const first = form(one.branchId);
      const sibling = { ...first, student: { ...first.student, name: 'Bilal Test' } };
      await apply(one.slug, first);
      await apply(one.slug, sibling);
      await apply(two.slug, { ...first, branchId: two.branchId });
      expect([(await stored(one.id)).length, (await stored(two.id)).length]).toEqual([2, 1]);
    });

    it('is limited to ten in an hour from one address', async () => {
      const { id, slug, branchId } = await owner();
      for (let sent = 0; sent < 10; sent += 1) {
        expect((await apply(slug, form(branchId))).status).toBe(201);
      }
      const { status, body } = await apply(slug, form(branchId));
      expect({ status, body }).toMatchObject({ status: 429, body: { code: 'TOO_MANY_REQUESTS' } });
      expect(body['detail']).toMatch(/^Please try again in \d+ minutes\.$/);
      expect(await stored(id)).toHaveLength(10);
    });
  });
}

export function officeScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { apply, enter, owner, member, post, get, inDatabase } = admissionClient(world);
  const names = async (cookie: string, query = '') => {
    const answer = await get(`applications${query}`, cookie);
    expect([query, answer.status]).toEqual([query, 200]);
    return (answer.body as ApplicationList).data.map(({ studentName }) => studentName);
  };
  const child = (name: string) => ({ student: { name, dateOfBirth: '2015-01-02' } });

  describe('the office list of applications', () => {
    it('has online and office applications together, with who entered them', async () => {
      const { id, slug, branchId, cookie } = await owner();
      await apply(slug, form(branchId, child('Online Child')));
      const entered = await enter(cookie, branchId, child('Office Child'));
      expect(entered).toMatchObject({
        status: 201,
        body: {
          source: 'office',
          status: 'new',
          enteredBy: 'Test Owner',
          consent: { method: 'paper', whatsapp: { accepted: false } },
        },
      });
      expect(await names(cookie)).toEqual(['Office Child', 'Online Child']);
      expect(await names(cookie, '?source=online')).toEqual(['Online Child']);
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'application.create',
        recordId: entered.body.id,
        newValue: { reference: entered.body.reference },
      });
    });

    it('is filtered and searched', async () => {
      const { id, branchId, cookie } = await owner();
      const add = async (name: string, more: object = {}) =>
        (await enter(cookie, branchId, { ...child(name), ...more })).body;
      const old = await add('Old Child', { course: 'Class 9' });
      const phone = newPhone();
      const guardian = { name: 'Zahid Test', relation: 'father', phone };
      const one = await add('Sana 100% Test', { guardian });
      await add('Hamza Test');
      // 30 June 2027, half past eleven in the evening in Pakistan.
      await inDatabase(id, (tx) =>
        tx.application.updateMany({
          where: { tenantId: id, id: old.id },
          data: { createdAt: new Date('2027-06-30T18:30:00Z') },
        }),
      );
      const cases: [string, string[]][] = [
        ['status=rejected', []],
        ['course=class%209', ['Old Child']],
        ['from=2027-06-30&to=2027-06-30', ['Old Child']],
        ['from=2027-07-01&to=2027-07-02', []],
        ['search=sana', ['Sana 100% Test']],
        ['search=ZAHID', ['Sana 100% Test']],
        [`search=${one.reference.toLowerCase()}`, ['Sana 100% Test']],
        [`search=0${phone.slice(3)}`, ['Sana 100% Test']],
        ['search=00%25', ['Sana 100% Test']],
        ['search=%25%25', []],
        ['search=__', []],
        ['status=new&search=sana', ['Sana 100% Test']],
      ];
      for (const [query, expected] of cases) {
        expect([query, await names(cookie, `?${query}`)]).toEqual([query, expected]);
      }
      const first = (await get('applications?limit=2', cookie)).body as ApplicationList;
      expect(first.page.hasMore).toBe(true);
      expect(await names(cookie, `?limit=2&cursor=${first.page.nextCursor}`)).toEqual([
        'Old Child',
      ]);
    });

    it('shows and accepts only the branches of the person', async () => {
      const boss = await owner();
      const south = (await post('branches', { name: 'South' }, boss.cookie)).body['id'] as string;
      await enter(boss.cookie, boss.branchId, child('North Child'));
      const hidden = (await enter(boss.cookie, south, child('South Child'))).body;

      const admin = await member(boss.id, 'admin', [boss.branchId]);
      expect(await names(admin)).toEqual(['North Child']);
      expect(await names(boss.cookie, `?branch_id=${south}`)).toEqual(['South Child']);
      expect((await get(`applications?branch_id=${south}`, admin)).status).toBe(404);
      expect((await get(`applications/${hidden.id}`, admin)).status).toBe(404);
      expect((await enter(admin, south)).status).toBe(404);
      expect((await enter(admin, boss.branchId)).status).toBe(201);
    });

    it('is only for those who manage admissions, while the feature is on', async () => {
      const boss = await owner();
      for (const role of ['teacher', 'accountant'] as const) {
        const cookie = await member(boss.id, role, 'all');
        expect((await get('applications', cookie)).status).toBe(403);
        expect((await enter(cookie, boss.branchId)).status).toBe(403);
      }
      expect(await names((await owner()).cookie)).toEqual([]);
      await world.setFeature(boss.id, 'admissions', false);
      expect((await get('applications', boss.cookie)).body).toMatchObject({
        code: 'FEATURE_DISABLED',
      });
    });
  });
}

export function decisionScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const {
    apply,
    enter,
    approve,
    reject,
    reopen,
    people,
    owner,
    member,
    get,
    patch,
    stored,
    inDatabase,
    collector,
  } = admissionClient(world);
  const seen = async (cookie: string, id: string) =>
    (await get(`applications/${id}`, cookie)).body as Application;

  describe('a decision about an application', () => {
    it('makes the student, the guardian and the number when it is approved', async () => {
      const { id, slug, branchId, cookie } = await collector();
      const body = form(branchId, {
        student: { name: 'Ayesha Test', dateOfBirth: '2016-05-04', identityNumber: IDENTITY },
        address: '12 Test Road',
        consent: { version: '2026-12-31', language: 'en', accepted: true, whatsapp: true },
      });
      await apply(slug, body);
      const [application] = await stored(id);
      const done = await approve(cookie, application!.id);

      const { students, guardians, links } = await people(id);
      expect(done).toEqual({
        status: 200,
        body: { status: 'approved', student: { id: students[0]!.id, studentNo: 'A-0001' } },
      });
      expect(students).toMatchObject([
        {
          studentNo: 'A-0001',
          name: 'Ayesha Test',
          branchId,
          address: '12 Test Road',
          identityLast4: '3218',
          applicationId: application!.id,
        },
      ]);
      expect(guardians).toMatchObject([{ name: 'Parent Test', phone: body.guardian.phone }]);
      expect(guardians[0]!.whatsappConsentedAt).toBeInstanceOf(Date);
      expect(links).toMatchObject([
        { studentId: students[0]!.id, guardianId: guardians[0]!.id, relation: 'mother' },
      ]);
      expect(await seen(cookie, application!.id)).toMatchObject({
        status: 'approved',
        decision: { by: 'Test Owner', reason: null, student: { studentNo: 'A-0001' } },
      });
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'application.approve',
        oldValue: { status: 'new' },
        newValue: { status: 'approved', studentNo: 'A-0001' },
      });
    });

    it('that is approved again, also at the same moment, makes one student', async () => {
      const { id, branchId, cookie } = await owner();
      const application = (await enter(cookie, branchId)).body;
      const answers = await Promise.all([1, 2, 3].map(() => approve(cookie, application.id)));
      answers.push(await approve(cookie, application.id));
      expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
      expect(new Set(answers.map(({ body }) => body.student.id)).size).toBe(1);

      const { students, guardians, links } = await people(id);
      expect([students.length, guardians.length, links.length]).toEqual([1, 1, 1]);
      const actions = (await world.auditRows(id)).map(({ action }) => action);
      expect(actions.filter((action) => action === 'application.approve')).toHaveLength(1);
    });

    it('gives different numbers when several are approved at once', async () => {
      const { id, branchId, cookie } = await owner();
      const phone = newPhone();
      const guardian = { name: 'Parent Test', relation: 'father', phone };
      const ids: string[] = [];
      for (const name of ['Ali Test', 'Zainab Khan', 'Omar Farooq', 'Hina Baig']) {
        const student = { name, dateOfBirth: `2015-0${ids.length + 1}-02` };
        ids.push((await enter(cookie, branchId, { student, guardian })).body.id);
      }
      const answers = await Promise.all(ids.map((one) => approve(cookie, one)));
      expect(answers.map(({ body }) => body.student.studentNo).sort()).toEqual([
        'A-0001',
        'A-0002',
        'A-0003',
        'A-0004',
      ]);
      // The same parent, once.
      const { guardians, links } = await people(id);
      expect([guardians.length, links.length]).toEqual([1, 4]);
    });

    it('uses new letters for later students, and the count goes on', async () => {
      const { id, branchId, cookie } = await owner();
      await approve(cookie, (await enter(cookie, branchId)).body.id);
      const settings = { settings: { studentNoPrefix: 'LHR' } };
      expect((await patch('institute', settings, cookie)).status).toBe(200);
      const student = { name: 'Second Person', dateOfBirth: '2012-02-02' };
      await approve(cookie, (await enter(cookie, branchId, { student })).body.id);
      const { students } = await people(id);
      expect(students.map(({ studentNo }) => studentNo)).toEqual(['A-0001', 'LHR-0002']);
    });

    it('that fails part-way leaves nothing behind', async () => {
      const { id, branchId, cookie } = await owner();
      const application = (await enter(cookie, branchId)).body;
      // Somebody has the next number already, so the student cannot be saved.
      const blocker = await inDatabase(id, (tx) =>
        tx.student.create({
          data: {
            tenantId: id,
            branchId,
            studentNo: 'A-0001',
            name: 'Blocker',
            dateOfBirth: new Date('2001-01-01'),
          },
        }),
      );
      expect((await approve(cookie, application.id)).status).toBe(500);
      expect(await seen(cookie, application.id)).toMatchObject({ status: 'new', decision: null });
      const { students, guardians, links } = await people(id);
      expect([students.length, guardians.length, links.length]).toEqual([1, 0, 0]);

      await inDatabase(id, (tx) =>
        tx.student.update({ where: { id: blocker.id }, data: { studentNo: 'OLD-1' } }),
      );
      const { body } = await approve(cookie, application.id);
      expect(body.student.studentNo).toBe('A-0001');
    });

    it('to reject needs a reason, and keeps it', async () => {
      const { id, branchId, cookie } = await owner();
      const application = (await enter(cookie, branchId)).body;
      expect((await reject(cookie, application.id, ' ')).status).toBe(400);
      expect((await reject(cookie, application.id)).status).toBe(200);
      expect(await seen(cookie, application.id)).toMatchObject({
        status: 'rejected',
        decision: { by: 'Test Owner', reason: 'No free place', student: null },
      });
      const list = (await get('applications?status=rejected', cookie)).body as ApplicationList;
      expect(list.data).toHaveLength(1);

      for (const again of [
        await approve(cookie, application.id),
        await reject(cookie, application.id),
      ]) {
        expect(again).toMatchObject({ status: 409, body: { code: 'ALREADY_DECIDED' } });
      }
      const other = (await enter(cookie, branchId)).body;
      await approve(cookie, other.id, { duplicateReason: 'Test data' });
      expect((await reject(cookie, other.id)).status).toBe(409);
      expect((await people(id)).students).toHaveLength(1);
    });

    it('to reject can be taken back with a reason, and the history keeps both', async () => {
      const { id, branchId, cookie } = await owner();
      const application = (await enter(cookie, branchId)).body;
      const early = await reopen(cookie, application.id);
      expect(early).toMatchObject({ status: 409, body: { code: 'NOT_REJECTED' } });
      await reject(cookie, application.id);
      expect((await reopen(cookie, application.id, ' ')).status).toBe(400);

      const both = await Promise.all([
        reopen(cookie, application.id),
        reopen(cookie, application.id),
      ]);
      expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(await seen(cookie, application.id)).toMatchObject({ status: 'new', decision: null });
      const opened = (await world.auditRows(id)).filter(
        ({ action }) => action === 'application.reopen',
      );
      expect(opened).toMatchObject([
        {
          oldValue: { status: 'rejected', reason: 'No free place' },
          newValue: { status: 'new', reason: 'A place is free now' },
        },
      ]);

      // Now it can be approved. That made a student, so it is final.
      expect((await approve(cookie, application.id)).status).toBe(200);
      expect((await reopen(cookie, application.id)).status).toBe(409);
      expect((await people(id)).students).toHaveLength(1);
    });

    it('is made only by those who manage this branch', async () => {
      const boss = await owner();
      const application = (await enter(boss.cookie, boss.branchId)).body;
      const outside = await member(boss.id, 'admin', []);
      const teacher = await member(boss.id, 'teacher', 'all');
      const cases: [string, number][] = [
        [outside, 404],
        [(await owner()).cookie, 404],
        [teacher, 403],
      ];
      for (const [cookie, expected] of cases) {
        expect((await approve(cookie, application.id)).status).toBe(expected);
        expect((await reject(cookie, application.id)).status).toBe(expected);
        expect((await reopen(cookie, application.id)).status).toBe(expected);
      }
      const admin = await member(boss.id, 'admin', [boss.branchId]);
      expect((await approve(admin, application.id)).status).toBe(200);
    });
  });
}

export function duplicateScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { enter, approve, reject, people, owner, member, post, get, collector } =
    admissionClient(world);
  const seen = async (cookie: string, id: string) =>
    ((await get(`applications/${id}`, cookie)).body as Application).duplicates;
  const parent = (phone: string) => ({ name: 'Parent Test', relation: 'father', phone });

  describe('a possible duplicate', () => {
    it('is shown with what is the same, and other children are not', async () => {
      const { branchId, cookie } = await collector();
      const phone = newPhone();
      const born = '2016-05-04';
      const add = async (name: string, dateOfBirth: string, more: object = {}) =>
        (await enter(cookie, branchId, { student: { name, dateOfBirth }, ...more })).body.id;
      const first = await add('Ayesha Khan', born, {
        student: { name: 'Ayesha Khan', dateOfBirth: born, identityNumber: IDENTITY },
        guardian: parent(phone),
      });
      const { body } = await approve(cookie, first);

      const cases: [string, object, string[]][] = [
        [
          'the name and date',
          { student: { name: 'Aisha Khan', dateOfBirth: born } },
          ['name_and_birth_date'],
        ],
        [
          'the name and phone',
          { student: { name: 'Khan Ayesha', dateOfBirth: '2016-04-05' }, guardian: parent(phone) },
          ['name_and_guardian_phone'],
        ],
        [
          'a name in Urdu',
          { student: { name: 'عائشہ خان', dateOfBirth: born }, guardian: parent(phone) },
          ['birth_date_and_guardian_phone'],
        ],
        [
          'the identity number',
          { student: { name: 'Nida', dateOfBirth: '2015-01-01', identityNumber: IDENTITY } },
          ['identity_number'],
        ],
        [
          'a brother',
          { student: { name: 'Bilal Khan', dateOfBirth: '2012-01-01' }, guardian: parent(phone) },
          [],
        ],
        ['a namesake', { student: { name: 'Ayesha Khan', dateOfBirth: '2011-11-11' } }, []],
        ['the same birthday', { student: { name: 'Omar Farooq', dateOfBirth: born } }, []],
      ];
      for (const [what, more, reasons] of cases) {
        const { id } = (await enter(cookie, branchId, more)).body;
        const found = (await seen(cookie, id))!;
        expect([what, found.matches.map((match) => match.reasons)]).toEqual([
          what,
          reasons.length > 0 ? [reasons] : [],
        ]);
        if (reasons.length > 0) {
          expect(found.matches[0]).toMatchObject({
            kind: 'student',
            id: body.student.id,
            number: 'A-0001',
            name: 'Ayesha Khan',
            dateOfBirth: born,
            guardians: [{ name: 'Parent Test', phone }],
          });
        }
        await reject(cookie, id);
      }
      expect(await seen(cookie, first)).toBeNull();
    });

    it('needs a reason to continue, and nothing is merged', async () => {
      const { id, branchId, cookie } = await owner();
      const [one, two] = [
        (await enter(cookie, branchId)).body,
        (await enter(cookie, branchId)).body,
      ];
      expect((await seen(cookie, one.id))!.matches).toMatchObject([
        { kind: 'application', id: two.id, number: two.reference },
      ]);
      expect(await approve(cookie, one.id)).toMatchObject({
        status: 409,
        body: { code: 'POSSIBLE_DUPLICATE' },
      });
      expect((await people(id)).students).toEqual([]);
      expect((await approve(cookie, one.id, { duplicateReason: ' ' })).status).toBe(400);

      const reason = { duplicateReason: 'Cousins with the same name' };
      expect((await approve(cookie, one.id, reason)).body.student.studentNo).toBe('A-0001');
      expect((await approve(cookie, two.id)).status).toBe(409);
      expect((await approve(cookie, two.id, reason)).body.student.studentNo).toBe('A-0002');
      expect((await people(id)).students).toHaveLength(2);
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'application.approve',
        newValue: { duplicates: 1, ...reason },
      });
    });

    it('of two approvals at the same moment stops at least one', async () => {
      const { id, branchId, cookie } = await owner();
      const both = [(await enter(cookie, branchId)).body, (await enter(cookie, branchId)).body];
      const answers = await Promise.all(both.map((one) => approve(cookie, one.id)));
      expect(answers.map(({ status }) => status)).toEqual([409, 409]);
      expect((await people(id)).students).toEqual([]);
    });

    it('in another branch is only counted, and in another institute not at all', async () => {
      const boss = await owner();
      const south = (await post('branches', { name: 'South' }, boss.cookie)).body['id'] as string;
      const hidden = (await enter(boss.cookie, south)).body;
      const { id } = (await enter(boss.cookie, boss.branchId)).body;
      const admin = await member(boss.id, 'admin', [boss.branchId]);
      expect(await seen(admin, id)).toEqual({ matches: [], inOtherBranches: 1 });
      expect((await seen(boss.cookie, id))!.matches).toMatchObject([{ id: hidden.id }]);
      expect((await approve(admin, id)).body).toMatchObject({ code: 'POSSIBLE_DUPLICATE' });

      const other = await owner();
      const theirs = (await enter(other.cookie, other.branchId)).body;
      expect(await seen(other.cookie, theirs.id)).toEqual({ matches: [], inOtherBranches: 0 });
    });
  });
}
