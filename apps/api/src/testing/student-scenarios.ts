import { EXCEL_TYPE } from '@ims/contracts';
import type { ImportCheck, PublicForm, Student, StudentList, UploadLink } from '@ims/contracts';
import type { Prisma } from '@ims/db';
import { beforeEach, describe, expect, it } from 'vitest';
import writeExcel from 'write-excel-file/node';
import type { Principal, RequestAccess } from '../session/principal.js';
import { ImportService } from '../students/import/import.service.js';
import { readRows, studentList, template } from '../students/import/workbook.js';
import { admissionClient, form, IDENTITY } from './admission-scenarios.js';
import { png } from './images.js';
import type { InstituteWorld } from './institute-scenarios.js';
import { newPhone } from './phone.js';

/** Calls the API as people who work with students. */
export function studentClient(world: InstituteWorld) {
  const client = admissionClient(world);
  const guardian = (phone = newPhone()) => ({ name: 'Parent Test', relation: 'father', phone });
  let born = 0;
  const newStudent = (branchId: string, name: string, more: object = {}) => {
    born += 1;
    // Every child has another birthday, so nobody looks like a duplicate.
    const date = new Date(Date.UTC(2000, 0, born)).toISOString().slice(0, 10);
    return { branchId, student: { name, dateOfBirth: date }, guardian: guardian(), ...more };
  };
  const add = async (cookie: string, branchId: string, name: string, more: object = {}) => {
    const { status, body } = await client.post(
      'students',
      newStudent(branchId, name, more),
      cookie,
    );
    return { status, body: body as unknown as Student };
  };
  const list = async (cookie: string, query = '') => {
    const answer = await client.get(`students${query}`, cookie);
    expect([query, answer.status]).toEqual([query, 200]);
    return answer.body as StudentList;
  };
  const names = async (cookie: string, query = '') =>
    (await list(cookie, query)).data.map(({ name }) => name).sort();
  const profile = async (cookie: string, id: string) =>
    (await client.get(`students/${id}`, cookie)).body as Student;

  /** A batch straight in the database. */
  const batch = (tenantId: string, branchId: string, teacherId: string | null = null) =>
    client.inDatabase(tenantId, async (tx) => {
      const course = await tx.course.create({ data: { tenantId, name: `Course ${newPhone()}` } });
      const known = await tx.academicSession.findFirst({ where: { tenantId } });
      const session =
        known ??
        (await tx.academicSession.create({
          data: {
            tenantId,
            name: '2026-27',
            startDate: new Date('2026-04-01'),
            endDate: new Date('2027-03-31'),
          },
        }));
      return tx.batch.create({
        data: {
          tenantId,
          branchId,
          courseId: course.id,
          academicSessionId: session.id,
          kind: 'batch',
          name: 'Morning',
          capacity: 30,
          teacherId,
        },
      });
    });
  const enrol = (
    tenantId: string,
    studentId: string,
    batchId: string,
    more: Partial<Prisma.EnrollmentUncheckedCreateInput> = {},
  ) =>
    client.inDatabase(tenantId, (tx) =>
      tx.enrollment.create({
        data: { tenantId, studentId, batchId, startedOn: new Date('2026-04-01'), ...more },
      }),
    );
  /** A member with their id in the institute. */
  const person = async (
    tenantId: string,
    role: 'admin' | 'teacher' | 'accountant' | 'parent',
    branches: 'all' | string[] = 'all',
  ) => {
    const cookie = await client.member(tenantId, role, branches);
    const { user } = (await client.get('me', cookie)).body as { user: { id: string } };
    const member = await client.inDatabase(tenantId, (tx) =>
      tx.membership.findFirst({ where: { tenantId, userId: user.id } }),
    );
    return { cookie, id: member!.id, userId: user.id };
  };
  return { ...client, guardian, newStudent, add, list, names, profile, batch, enrol, person };
}

export function studentScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { add, list, names, profile, batch, enrol, person, owner, post, patch, get } =
    studentClient(world);

  describe('students', () => {
    it('are added with a number and a guardian, and shown with everything', async () => {
      const { id, branchId, cookie } = await owner();
      const { status, body } = await add(cookie, branchId, 'Ayesha Khan', {
        address: '12 Test Road',
      });
      expect({ status, body }).toMatchObject({
        status: 201,
        body: {
          studentNo: 'A-0001',
          name: 'Ayesha Khan',
          status: 'active',
          branchId,
          guardians: [{ name: 'Parent Test', relation: 'father', isMain: true }],
          siblings: [],
          enrollments: [],
          private: { address: '12 Test Road', identityLast4: null, documents: [] },
        },
      });
      expect(await profile(cookie, body.id)).toEqual(body);
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'student.create',
        newValue: { studentNo: 'A-0001' },
      });
    });

    it('are found by part of a name or by number, and filtered', async () => {
      const boss = await owner();
      const south = (await post('branches', { name: 'South' }, boss.cookie)).body['id'] as string;
      const one = (await add(boss.cookie, boss.branchId, 'Muhammad Ali Raza')).body;
      const two = (await add(boss.cookie, south, 'Aliya Noor')).body;
      await add(boss.cookie, south, 'Hamza 100% Test');
      await patch(`students/${two.id}`, { status: 'left' }, boss.cookie);
      const morning = await batch(boss.id, boss.branchId);
      await enrol(boss.id, one.id, morning.id);

      const cases: [string, string[]][] = [
        ['?search=ali', ['Aliya Noor', 'Muhammad Ali Raza']],
        ['?search=I%20RAZ', ['Muhammad Ali Raza']],
        [`?search=${two.studentNo.toLowerCase()}`, ['Aliya Noor']],
        ['?search=%25%25', []],
        ['?search=0%25', ['Hamza 100% Test']],
        ['?search=ali&status=active', ['Muhammad Ali Raza']],
        [`?branch_id=${south}`, ['Aliya Noor', 'Hamza 100% Test']],
        [`?batch_id=${morning.id}`, ['Muhammad Ali Raza']],
      ];
      for (const [query, expected] of cases) {
        expect([query, await names(boss.cookie, query)]).toEqual([query, expected]);
      }
      const first = await list(boss.cookie, '?limit=2');
      expect(first.page.hasMore).toBe(true);
      const rest = await list(boss.cookie, `?limit=2&cursor=${first.page.nextCursor}`);
      expect(rest).toMatchObject({
        data: [{ id: one.id, batches: [{ id: morning.id, name: 'Morning' }] }],
        page: { hasMore: false, nextCursor: null },
      });
      expect((await get('students?limit=101', boss.cookie)).status).toBe(400);
    });

    it('are shown to a teacher only from their own batches, without private details', async () => {
      const boss = await owner();
      const teacher = await person(boss.id, 'teacher');
      const [mine, other] = [
        await batch(boss.id, boss.branchId, teacher.id),
        await batch(boss.id, boss.branchId),
      ];
      const own = (await add(boss.cookie, boss.branchId, 'Own Student')).body;
      const old = (await add(boss.cookie, boss.branchId, 'Old Student')).body;
      const foreign = (await add(boss.cookie, boss.branchId, 'Foreign Student')).body;
      await enrol(boss.id, own.id, mine.id);
      await enrol(boss.id, old.id, mine.id, { status: 'left', endedOn: new Date('2026-05-01') });
      await enrol(boss.id, foreign.id, other.id);

      expect(await names(teacher.cookie)).toEqual(['Own Student']);
      expect(await names(teacher.cookie, '?search=student')).toEqual(['Own Student']);
      expect(await names(teacher.cookie, `?batch_id=${other.id}`)).toEqual([]);
      expect(await profile(teacher.cookie, own.id)).toMatchObject({ id: own.id, private: null });
      for (const { id } of [old, foreign]) {
        expect((await get(`students/${id}`, teacher.cookie)).status).toBe(404);
      }
      expect((await add(teacher.cookie, boss.branchId, 'Not Allowed')).status).toBe(403);
      expect((await patch(`students/${own.id}`, { name: 'No' }, teacher.cookie)).status).toBe(403);
    });

    it('stay inside the branches and the institute', async () => {
      const boss = await owner();
      const south = (await post('branches', { name: 'South' }, boss.cookie)).body['id'] as string;
      const north = (await add(boss.cookie, boss.branchId, 'North Student')).body;
      const hidden = (await add(boss.cookie, south, 'South Student')).body;
      const admin = await person(boss.id, 'admin', [boss.branchId]);
      const accountant = await person(boss.id, 'accountant');

      expect(await names(admin.cookie)).toEqual(['North Student']);
      expect((await add(admin.cookie, south, 'Wrong Branch')).status).toBe(404);
      expect((await patch(`students/${north.id}`, { branchId: south }, admin.cookie)).status).toBe(
        404,
      );
      // An accountant sees everybody, without what only the office needs.
      expect(await names(accountant.cookie)).toEqual(['North Student', 'South Student']);
      expect((await profile(accountant.cookie, north.id)).private).toBeNull();
      for (const cookie of [admin.cookie, (await owner()).cookie]) {
        expect((await get(`students/${hidden.id}`, cookie)).status).toBe(404);
        expect((await patch(`students/${hidden.id}`, { name: 'Taken' }, cookie)).status).toBe(404);
      }
    });

    it('are changed one field at a time, with the old value in the audit log', async () => {
      const { id, branchId, cookie } = await owner();
      const { body } = await add(cookie, branchId, 'Wrong Nmae');
      const changed = await patch(`students/${body.id}`, { name: 'Right Name' }, cookie);
      expect(changed.body).toEqual({ ...body, name: 'Right Name' });
      expect((await world.auditRows(id)).at(-1)).toMatchObject({
        action: 'student.update',
        oldValue: { name: 'Wrong Nmae' },
        newValue: { name: 'Right Name' },
      });
      for (const wrong of [{}, { studentNo: 'A-9999' }, { dateOfBirth: '2999-01-01' }]) {
        expect((await patch(`students/${body.id}`, wrong, cookie)).status).toBe(400);
      }
    });

    it('that are here already need a reason', async () => {
      const { branchId, cookie } = await owner();
      const student = { name: 'Bilal Khan', dateOfBirth: '2014-02-03' };
      await add(cookie, branchId, '', { student });
      const again = await add(cookie, branchId, '', { student });
      expect(again).toMatchObject({ status: 409, body: { code: 'POSSIBLE_DUPLICATE' } });
      const duplicateReason = 'Another boy with this name';
      const forced = await add(cookie, branchId, '', { student, duplicateReason });
      expect(forced.body.studentNo).toBe('A-0002');
    });
  });
}

export function familyScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const {
    add,
    profile,
    person,
    guardian,
    enter,
    approve,
    owner,
    post,
    patch,
    remove,
    get,
    people,
  } = studentClient(world);
  const send = async (cookie: string, content: Buffer, contentType: string) => {
    const { body } = await post(
      'students/documents/upload-url',
      { contentType, sizeBytes: content.length },
      cookie,
    );
    const { fileId, upload } = body as unknown as UploadLink;
    await world.atStorage('PUT', upload.url, content, contentType);
    return { fileId, checked: await post(`students/documents/${fileId}/complete`, {}, cookie) };
  };

  describe('the family of a student', () => {
    it('has one guardian for several children, who see each other as siblings', async () => {
      const boss = await owner();
      const south = (await post('branches', { name: 'South' }, boss.cookie)).body['id'] as string;
      const parent = guardian();
      const more = { guardian: parent };
      const first = (await add(boss.cookie, boss.branchId, 'First Child', more)).body;
      const second = (await add(boss.cookie, boss.branchId, 'Second Child', more)).body;
      const third = (await add(boss.cookie, south, 'Third Child', more)).body;
      expect((await people(boss.id)).guardians).toHaveLength(1);
      expect((await profile(boss.cookie, first.id)).siblings.map(({ id }) => id)).toEqual([
        second.id,
        third.id,
      ]);
      const admin = await person(boss.id, 'admin', [boss.branchId]);
      expect((await profile(admin.cookie, first.id)).siblings).toMatchObject([{ id: second.id }]);
    });

    it('can have more guardians, with one main contact', async () => {
      const { id, branchId, cookie } = await owner();
      const child = (await add(cookie, branchId, 'One Child')).body;
      const mother = { ...guardian(), name: 'Mother Test', relation: 'mother' };
      const path = `students/${child.id}/guardians`;
      const { status, body } = await post(path, mother, cookie);
      const [father, added] = (body as unknown as Student).guardians;
      expect({ status, father, added }).toMatchObject({
        status: 201,
        father: { isMain: true },
        added: { name: 'Mother Test', relation: 'mother', isMain: false },
      });
      expect((await post(path, mother, cookie)).body).toMatchObject({ code: 'GUARDIAN_LINKED' });
      const first = await remove(`${path}/${father!.id}`, {}, cookie);
      expect(first.body).toMatchObject({ code: 'MAIN_GUARDIAN' });

      const phone = guardian().phone;
      await patch(`${path}/${added!.id}`, { isMain: true, phone, email: 'M@Example.com' }, cookie);
      expect((await profile(cookie, child.id)).guardians).toMatchObject([
        { isMain: false },
        { isMain: true, phone, email: 'm@example.com' },
      ]);
      expect((await remove(`${path}/${father!.id}`, {}, cookie)).status).toBe(200);
      expect((await profile(cookie, child.id)).guardians).toHaveLength(1);
      // The person stays: there may be other children.
      expect((await people(id)).guardians).toHaveLength(2);
      const actions = (await world.auditRows(id)).slice(-3).map(({ action }) => action);
      expect(actions).toEqual([
        'student.guardian_add',
        'student.guardian_update',
        'student.guardian_remove',
      ]);
    });

    it('cannot be reached from another branch or institute', async () => {
      const boss = await owner();
      const child = (await add(boss.cookie, boss.branchId, 'One Child')).body;
      const path = `students/${child.id}/guardians`;
      const known = `${path}/${child.guardians[0]!.id}`;
      const outside = [(await owner()).cookie, (await person(boss.id, 'admin', [])).cookie];
      for (const cookie of outside) {
        expect((await post(path, guardian(), cookie)).status).toBe(404);
        expect((await patch(known, { name: 'Taken' }, cookie)).status).toBe(404);
        expect((await remove(known, {}, cookie)).status).toBe(404);
      }
      const teacher = await person(boss.id, 'teacher');
      expect((await post(path, guardian(), teacher.cookie)).status).toBe(403);
    });
  });

  describe('the documents of a student', () => {
    it('are private, with a link that works for ten minutes', async () => {
      const boss = await owner();
      const child = (await add(boss.cookie, boss.branchId, 'One Child')).body;
      const content = png(100, 100);
      const { fileId, checked } = await send(boss.cookie, content, 'image/png');
      expect(checked.body).toMatchObject({ status: 'ready' });
      const path = `students/${child.id}/documents`;
      const { status, body } = await post(path, { fileId, kind: 'photo' }, boss.cookie);
      const documents = (body as unknown as Student).private!.documents;
      expect({ status, documents }).toMatchObject({
        status: 201,
        documents: [{ fileId, kind: 'photo', contentType: 'image/png' }],
      });
      const { url } = documents[0]!;
      expect((await world.atStorage('GET', url)).content).toEqual(content);

      expect((await post(path, { fileId, kind: 'photo' }, boss.cookie)).body).toMatchObject({
        code: 'DOCUMENT_NOT_READY',
      });
      const other = await owner();
      const theirs = (await add(other.cookie, other.branchId, 'Their Child')).body;
      const stolen = await post(
        `students/${theirs.id}/documents`,
        { fileId, kind: 'photo' },
        other.cookie,
      );
      expect(stolen.status).toBe(422);
      expect((await get(`students/${child.id}`, other.cookie)).status).toBe(404);
    });

    it('come along from the application', async () => {
      const { branchId, cookie } = await owner();
      const { fileId } = await send(cookie, png(100, 100), 'image/png');
      const documents = [{ fileId, kind: 'birth_certificate' }];
      const application = (await enter(cookie, branchId, { documents })).body;
      const { student } = (await approve(cookie, application.id)).body;
      expect((await profile(cookie, student.id)).private!.documents).toMatchObject(documents);
    });
  });
}

export function identityScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { add, profile, owner, collector, apply, get, patch, inDatabase } = studentClient(world);
  const born = '2016-05-04';
  const withNumber = {
    student: { name: 'Ayesha Khan', dateOfBirth: born, identityNumber: IDENTITY },
  };

  describe('an identity number', () => {
    it('is not collected until the institute needs it', async () => {
      const { slug, branchId, cookie } = await owner();
      const refused = { status: 422, body: { code: 'IDENTITY_NOT_COLLECTED' } };
      expect(await add(cookie, branchId, '', withNumber)).toMatchObject(refused);
      expect(await apply(slug, form(branchId, withNumber))).toMatchObject(refused);
      const { id } = (await add(cookie, branchId, 'No Number')).body;
      const change = await patch(`students/${id}`, { identityNumber: IDENTITY }, cookie);
      expect(change.status).toBe(422);
      const asked = async () =>
        ((await get(`public/${slug}/application-form`, '')).body as PublicForm).collectIdentity;
      expect(await asked()).toBe(false);
      await patch('institute', { settings: { collectIdentity: true } }, cookie);
      expect(await asked()).toBe(true);
      expect((await apply(slug, form(branchId, withNumber))).status).toBe(201);
    });

    it('shows only its last 4 digits, and can be changed and removed', async () => {
      const { id, branchId, cookie } = await collector();
      const { body } = await add(cookie, branchId, '', withNumber);
      expect(body.private!.identityLast4).toBe('3218');
      const row = () =>
        inDatabase(id, async (tx) => ({
          ...(await tx.student.findFirst({ where: { tenantId: id, id: body.id } }))!,
        }));
      const first = await row();
      expect(first.identitySealed).not.toContain('7654321');

      await patch(`students/${body.id}`, { identityNumber: '00000-1111111-9' }, cookie);
      expect((await profile(cookie, body.id)).private!.identityLast4).toBe('1119');
      expect((await row()).identityHash).not.toBe(first.identityHash);
      await patch(`students/${body.id}`, { identityNumber: null }, cookie);
      expect(await row()).toMatchObject({
        identitySealed: null,
        identityHash: null,
        identityLast4: null,
      });
      const audit = JSON.stringify(await world.auditRows(id));
      expect(audit).toContain('1119');
      expect(audit).not.toMatch(/7654321|1111111/);
    });
  });
}

const HEADINGS = [
  'Student name *',
  'Date of birth *',
  'Gender',
  'B-Form or CNIC',
  'Guardian name *',
  'Relation *',
  'Guardian phone *',
  'Guardian email',
  'Address',
  'Course',
  'Batch',
];
type ExcelRow = (string | number | Date | null)[];

/** Uploads Excel files as the office does. */
export function importClient(world: InstituteWorld) {
  const client = studentClient(world);
  const upload = async (cookie: string, file: Buffer) => {
    const { body } = await client.post(
      'students/import/upload-url',
      { sizeBytes: file.length },
      cookie,
    );
    const link = body as unknown as UploadLink;
    await world.atStorage('PUT', link.upload.url, file, EXCEL_TYPE);
    return link.fileId;
  };
  const excel = (rows: ExcelRow[], headings: string[] = HEADINGS) =>
    writeExcel([{ data: [headings, ...rows], dateFormat: 'dd/mm/yyyy' }]).toBuffer();
  const check = async (cookie: string, branchId: string, file: Buffer) => {
    const fileId = await upload(cookie, file);
    const { status, body } = await client.post(
      'students/import/check',
      { fileId, branchId },
      cookie,
    );
    return { status, body: body as unknown as ImportCheck & { code?: string } };
  };
  return { ...client, upload, excel, check };
}

export function importCheckScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const {
    add,
    list,
    names,
    batch,
    enrol,
    person,
    owner,
    collector,
    get,
    post,
    inDatabase,
    ...more
  } = importClient(world);
  const { excel, check, upload } = more;
  const born = new Date('2015-04-25');

  describe('the check of an Excel file', () => {
    it('gives a template that can be filled in and sent back', async () => {
      const { branchId, cookie } = await owner();
      expect((await get('students/import/template', cookie)).status).toBe(200);
      const { headings, rows } = await readRows(await template());
      expect({ headings, rows }).toEqual({
        headings: ['Admission number', ...HEADINGS],
        rows: [],
      });
      const empty = await check(cookie, branchId, await template());
      expect(empty).toMatchObject({ status: 200, body: { rows: 0, problems: [] } });
    });

    it('lists every problem with its row, and saves nothing', async () => {
      const boss = await collector();
      const known = { name: 'Bilal Ahmed', dateOfBirth: '2015-04-25', identityNumber: IDENTITY };
      const old = (await add(boss.cookie, boss.branchId, '', { student: known })).body;
      const full = await batch(boss.id, boss.branchId);
      await inDatabase(boss.id, async (tx) => {
        await tx.batch.updateMany({ where: { id: full.id }, data: { capacity: 2 } });
        await tx.course.updateMany({ where: { id: full.courseId }, data: { name: 'Physics' } });
      });
      await enrol(boss.id, old.id, full.id);
      const file = await excel([
        // 2 and 3: right, once as Excel keeps it and once as people write it.
        [
          'Sana Test',
          born,
          'Female',
          null,
          'Parent One',
          'Mother',
          3000000001,
          null,
          null,
          'physics',
          'MORNING',
        ],
        [
          'Umar Test',
          '5/4/2015',
          null,
          '00000-1111111-9',
          'Parent One',
          'father',
          '0300 0000002',
          'P@example.com',
          'Lahore',
          null,
          null,
        ],
        [null, '31/02/2015', 'x', '12', null, 'boss', '123', 'no', 'a', null, null],
        [
          'Bilal Ahmad',
          born,
          null,
          null,
          'Parent',
          'father',
          '03000000003',
          null,
          null,
          null,
          null,
        ],
        ['Sanaa Test', born, null, null, 'Parent', 'father', '03000000003', null, null, null, null],
        [
          'Other Name',
          '01/01/2014',
          null,
          '0000076543218',
          'Parent',
          'father',
          '03000000003',
          null,
          null,
          null,
          null,
        ],
        [
          'Ali Test',
          born,
          null,
          null,
          'Parent',
          'father',
          '03000000003',
          null,
          null,
          'Physics',
          'Evening',
        ],
        [
          'Nida Test',
          born,
          null,
          null,
          'Parent',
          'father',
          '03000000003',
          null,
          null,
          'Physics',
          'Morning',
        ],
      ]);
      const { status, body } = await check(boss.cookie, boss.branchId, file);
      expect(status).toBe(200);
      expect(body).toMatchObject({ rows: 8, ready: 2, invalid: 3, duplicates: 3, doubtful: 0 });
      expect(body.problems.map(({ row, column, code }) => [row, column, code])).toEqual([
        [4, 'student_name', 'required'],
        [4, 'date_of_birth', 'date_not_valid'],
        [4, 'gender', 'not_valid'],
        [4, 'identity_number', 'not_valid'],
        [4, 'guardian_name', 'required'],
        [4, 'relation', 'not_valid'],
        [4, 'guardian_phone', 'phone_not_valid'],
        [4, 'guardian_email', 'not_valid'],
        [4, 'address', 'not_valid'],
        [5, null, 'already_here'],
        [6, null, 'twice_in_file'],
        [7, null, 'already_here'],
        [8, 'batch', 'batch_unknown'],
        [9, 'batch', 'batch_full'],
      ]);
      expect(body.problems[9]!.message).toContain(old.studentNo);
      expect(JSON.stringify(body)).not.toMatch(/7654321|1111111/);
      expect(await names(boss.cookie)).toEqual(['Bilal Ahmed']);
    });

    it('refuses identity numbers that the institute does not collect', async () => {
      const { branchId, cookie } = await owner();
      const row = ['Umar Test', born, null, IDENTITY, 'Parent', 'father', '03000000003'];
      const { body } = await check(cookie, branchId, await excel([row]));
      expect(body.problems).toMatchObject([{ row: 2, code: 'identity_not_collected' }]);
    });

    it('refuses a wrong file, other headings and other people', async () => {
      const boss = await owner();
      const wrong = await check(boss.cookie, boss.branchId, Buffer.from('a,b,c'));
      expect(wrong).toMatchObject({ status: 422, body: { code: 'FILE_NOT_READABLE' } });
      const columns = await check(boss.cookie, boss.branchId, await excel([], ['Name']));
      expect(columns).toMatchObject({ status: 422, body: { code: 'WRONG_COLUMNS' } });

      const fileId = await upload(boss.cookie, await template());
      const other = await owner();
      const theirs = { fileId, branchId: other.branchId };
      expect((await post('students/import/check', theirs, other.cookie)).status).toBe(404);
      const teacher = await person(boss.id, 'teacher');
      const own = { fileId, branchId: boss.branchId };
      expect((await post('students/import/check', own, teacher.cookie)).status).toBe(403);
      const admin = await person(boss.id, 'admin', []);
      expect((await post('students/import/check', own, admin.cookie)).status).toBe(404);
      expect((await list(boss.cookie)).data).toEqual([]);
    });
  });
}

export function importStartScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const { excel, upload, owner, collector, person, get, post, inDatabase } = importClient(world);
  const row = (name: string, day: number, number: string | null = null): ExcelRow => [
    name,
    `${day}/04/2015`,
    null,
    number,
    'Parent',
    'father',
    '03000000001',
  ];

  describe('the import of an Excel file', () => {
    it('answers with a job at once, and the same file starts one job', async () => {
      const { id, branchId, cookie } = await collector();
      const file = await excel([
        row('One Child', 1, IDENTITY),
        row('Two Child', 99),
        row('One Child', 1),
      ]);
      const body = { fileId: await upload(cookie, file), branchId };
      const [one, two] = await Promise.all([
        post('students/import', body, cookie),
        post('students/import', body, cookie),
      ]);
      expect([one.status, two.status]).toEqual([202, 202]);
      expect(one.body).toEqual(two.body);
      expect((await post('students/import', body, cookie)).body).toEqual(one.body);

      const { jobId } = one.body as { jobId: string };
      expect((await get(`jobs/${jobId}`, cookie)).body).toMatchObject({
        id: jobId,
        status: 'waiting',
        done: 0,
        total: 1,
        finishedAt: null,
        result: {
          imported: 0,
          skipped: 1,
          invalid: 1,
          problems: [
            { row: 3, column: 'date_of_birth', code: 'date_not_valid' },
            { row: 4, column: null, code: 'twice_in_file' },
          ],
        },
      });
      const [waiting, events] = await inDatabase(id, async (tx) => [
        await tx.importRow.findMany({ where: { tenantId: id, status: 'waiting' } }),
        await tx.outboxEvent.findMany({ where: { tenantId: id, type: 'student.import' } }),
      ]);
      expect(events).toHaveLength(1);
      expect(waiting).toMatchObject([{ row: 2, data: { student: { name: 'One Child' } } }]);
      expect(JSON.stringify(waiting)).not.toContain('7654321');
    });

    it('goes on after a failure when it is started again', async () => {
      const { id, branchId, cookie } = await owner();
      const body = { fileId: await upload(cookie, await excel([row('One Child', 1)])), branchId };
      const { jobId } = (await post('students/import', body, cookie)).body as { jobId: string };
      await inDatabase(id, (tx) =>
        tx.job.updateMany({ where: { tenantId: id, id: jobId }, data: { status: 'failed' } }),
      );
      expect((await post('students/import', body, cookie)).body).toEqual({ jobId });
      expect((await get(`jobs/${jobId}`, cookie)).body).toMatchObject({ status: 'waiting' });
    });

    it('is refused without a good row, and closed to other people', async () => {
      const boss = await owner();
      const start = async (rows: ExcelRow[]) => {
        const fileId = await upload(boss.cookie, await excel(rows));
        const body = { fileId, branchId: boss.branchId };
        return { body, answer: await post('students/import', body, boss.cookie) };
      };
      const empty = await start([row('Bad Date', 99)]);
      expect(empty.answer).toMatchObject({ status: 422, body: { code: 'NOTHING_TO_IMPORT' } });
      const { body, answer } = await start([row('One Child', 1)]);
      const { jobId } = answer.body as { jobId: string };
      const outside = [(await owner()).cookie, (await person(boss.id, 'admin', [])).cookie];
      for (const cookie of outside) {
        expect((await get(`jobs/${jobId}`, cookie)).status).toBe(404);
        expect((await post('students/import', body, cookie)).status).toBe(404);
      }
      const teacher = await person(boss.id, 'teacher');
      expect((await get(`jobs/${jobId}`, teacher.cookie)).status).toBe(403);
      expect((await post('students/import', body, teacher.cookie)).status).toBe(403);
    });
  });
}

export function importNumberScenarios(world: InstituteWorld): void {
  beforeEach(async () => {
    await world.resetLimits();
  });
  const client = importClient(world);
  const { add, excel, upload, check, owner, person, batch, enrol, get, post, inDatabase } = client;
  const NUMBERED = ['Admission number', ...HEADINGS];
  const PHONE = '03000000009';
  const line = (number: string | null, name: string, phone = PHONE): ExcelRow => [
    number,
    name,
    '25/04/2015',
    null,
    null,
    'Parent Test',
    'father',
    phone,
  ];
  const known = async (boss: { cookie: string; branchId: string }) =>
    (
      await add(boss.cookie, boss.branchId, '', {
        student: { name: 'Ali Raza', dateOfBirth: '2015-04-25' },
        guardian: { name: 'Parent Test', relation: 'father', phone: PHONE },
      })
    ).body;
  const problems = (body: ImportCheck) =>
    body.problems.map(({ row, code, reason }) => [row, reason ?? code]);

  describe('the admission number in an Excel file', () => {
    it('says that the student is here, whatever else the row has', async () => {
      const boss = await owner();
      const { studentNo } = await known(boss);
      const file = await excel(
        [
          line(studentNo.toLowerCase(), 'علی رضا'),
          [studentNo, null, 'wrong'],
          line('A-9999', 'Somebody Else'),
          line(null, 'Sana Test', '03000000008'),
        ],
        NUMBERED,
      );
      const { body } = await check(boss.cookie, boss.branchId, file);
      expect(body).toMatchObject({ rows: 4, ready: 1, duplicates: 2, invalid: 1, doubtful: 0 });
      expect(problems(body)).toEqual([
        [2, 'already_here'],
        [3, 'already_here'],
        [4, 'number_unknown'],
      ]);
      // The number of another institute says nothing here.
      const other = await owner();
      const theirs = await excel([line(studentNo, 'Ali Raza')], NUMBERED);
      const elsewhere = await check(other.cookie, other.branchId, theirs);
      expect(problems(elsewhere.body)).toEqual([[2, 'number_unknown']]);
    });

    it('is missing for a child who may be here, so a person has to answer', async () => {
      const boss = await owner();
      const { studentNo } = await known(boss);
      const rows = [line(null, 'علی رضا'), line(null, 'Hamza Raza')];
      const file = await excel(rows, NUMBERED);
      const checked = (await check(boss.cookie, boss.branchId, file)).body;
      expect(checked).toMatchObject({ ready: 0, duplicates: 0, invalid: 0, doubtful: 2 });
      expect(checked.problems).toMatchObject([
        {
          row: 2,
          code: 'already_here',
          reason: 'maybe_here',
          match: { studentNo, name: 'Ali Raza' },
        },
        {
          row: 3,
          code: 'already_here',
          reason: 'maybe_here',
          match: { studentNo, name: 'Ali Raza' },
        },
      ]);

      const request = { fileId: await upload(boss.cookie, file), branchId: boss.branchId };
      const start = (answers?: object[]) =>
        post('students/import', { ...request, answers }, boss.cookie);
      const same = { row: 2, sameChild: true };
      for (const answers of [undefined, [same]]) {
        expect(await start(answers)).toMatchObject({
          status: 422,
          body: { code: 'ANSWERS_NEEDED' },
        });
      }
      const started = await start([same, { row: 3, sameChild: false }]);
      expect(started.status).toBe(202);
      const { jobId } = started.body as { jobId: string };
      const saved = await inDatabase(boss.id, (tx) =>
        tx.importRow.findMany({ where: { tenantId: boss.id, jobId } }),
      );
      expect(saved.sort((a, b) => a.row - b.row)).toMatchObject([
        { row: 2, status: 'skipped', problems: [{ code: 'already_here' }] },
        { row: 3, status: 'waiting', data: { otherChild: true } },
      ]);
      // What is saved about a skipped row has no name in it.
      expect(JSON.stringify(saved[0]!.problems)).not.toContain('Raza');
    });

    it('comes back in a list after the import, which can be sent again', async () => {
      const boss = await owner();
      const student = await known(boss);
      const { id: batchId } = await batch(boss.id, boss.branchId);
      await enrol(boss.id, student.id, batchId);
      const job = (status: string) =>
        inDatabase(boss.id, async (tx) => {
          const tenantId = boss.id;
          const member = await tx.membership.findFirst({ where: { tenantId } });
          const { id } = await tx.job.create({
            data: {
              tenantId,
              kind: 'student.import',
              branchId: boss.branchId,
              status,
              total: 1,
              createdBy: member!.userId,
            },
          });
          const row = { tenantId, jobId: id, row: 2, problems: [] };
          await tx.importRow.createMany({
            data: [{ ...row, status: 'imported', studentId: student.id }],
          });
          return id;
        });
      const at = async (cookie: string, id: string) =>
        (await get(`students/import/${id}/students`, cookie)).status;
      const done = await job('done');
      expect(await at(boss.cookie, done)).toBe(200);
      expect((await world.auditRows(boss.id)).at(-1)).toMatchObject({
        action: 'student.import_list',
        newValue: { students: 1 },
      });
      expect(await at(boss.cookie, await job('running'))).toBe(409);
      const outside = [(await owner()).cookie, (await person(boss.id, 'admin', [])).cookie];
      for (const cookie of outside) expect(await at(cookie, done)).toBe(404);
      expect(await at((await person(boss.id, 'teacher')).cookie, done)).toBe(403);

      // The file has the number, the class and the form of the template. Sent again, it adds nobody.
      const imports = world.app().get(ImportService);
      const { userId } = await person(boss.id, 'admin');
      const principal = { tenantId: boss.id, userId } as Principal;
      const access = {
        allBranches: true,
        branchIds: [],
        permissions: [],
      } as unknown as RequestAccess;
      const list = await imports.added(principal, access, done);
      expect(list).toMatchObject([
        {
          admission_number: student.studentNo,
          student_name: 'Ali Raza',
          date_of_birth: '25/04/2015',
          guardian_name: 'Parent Test',
          guardian_phone: '+923000000009',
          batch: 'Morning',
        },
      ]);
      const again = await check(boss.cookie, boss.branchId, await studentList(list));
      expect(again.body).toMatchObject({ rows: 1, ready: 0, duplicates: 1, invalid: 0 });
    });
  });
}
