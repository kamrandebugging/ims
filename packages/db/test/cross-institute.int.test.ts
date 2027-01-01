import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDemoData, seedInstituteId, SEED_USERS } from '../prisma/seed-data.js';
import { createPrismaClient, type Prisma, type PrismaClient } from '../src/index.js';
import { actAs } from './support/institute.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

let db: PrismaClient;
beforeAll(() => void (db = createPrismaClient(url)));
afterAll(() => db.$disconnect());

const academy = seedInstituteId(1);
const school = seedInstituteId(2);

/** One row written for another institute, for each table that holds institute data. */
const INSERTS: Record<string, (ids: { membership: string; branch: string }) => string> = {
  tenants: () =>
    `INSERT INTO tenants (id, name, slug, type)
     VALUES ('${randomUUID()}', 'Other', 'other-${randomUUID()}', 'school')`,
  branches: () => `INSERT INTO branches (tenant_id, name) VALUES ('${school}', 'Other')`,
  memberships: () =>
    `INSERT INTO memberships (tenant_id, user_id, role)
     VALUES ('${school}', '${SEED_USERS[0]!.id}', 'admin')`,
  membership_branches: ({ membership, branch }) =>
    `INSERT INTO membership_branches (tenant_id, membership_id, branch_id)
     VALUES ('${school}', '${membership}', '${branch}')`,
  audit_logs: () =>
    `INSERT INTO audit_logs (tenant_id, actor_type, action, record_type, record_id)
     VALUES ('${school}', 'worker', 'test.cross', 'test', '${school}')`,
  roles: () => `INSERT INTO roles (tenant_id, name, base) VALUES ('${school}', 'Other', 'admin')`,
  role_permissions: () =>
    `INSERT INTO role_permissions (tenant_id, role_id, permission, scope)
     SELECT '${school}', gen_random_uuid(), 'fee.view', 'all'`,
  tenant_settings: () =>
    `INSERT INTO tenant_settings (tenant_id, grouping, fee_basis, attendance_mode, exam_style)
     VALUES ('${school}', 'class_section', 'monthly', 'daily', 'terms')`,
  tenant_features: () =>
    `INSERT INTO tenant_features (tenant_id, feature, enabled) VALUES ('${school}', 'fees', true)`,
  files: () =>
    `INSERT INTO files (tenant_id, purpose, content_type, size_bytes, created_by)
     VALUES ('${school}', 'logo', 'image/png', 1, '${SEED_USERS[0]!.id}')`,
  academic_sessions: () =>
    `INSERT INTO academic_sessions (tenant_id, name, start_date, end_date)
     VALUES ('${school}', 'Other', '1901-01-01', '1901-12-31')`,
  invitations: () =>
    `INSERT INTO invitations
       (tenant_id, name, phone, role, token_hash, expires_at, invited_by)
     VALUES ('${school}', 'Other', '+920000000000', 'teacher', '${randomUUID()}', now(),
       '${SEED_USERS[0]!.id}')`,
  invitation_branches: () =>
    `INSERT INTO invitation_branches (tenant_id, invitation_id, branch_id)
     SELECT '${school}', i.id, b.id FROM invitations i, branches b LIMIT 1`,
  applications: () =>
    `INSERT INTO applications (tenant_id, branch_id, reference, source, course, student_name,
       date_of_birth, guardian_name, guardian_relation, guardian_phone, consent_version,
       consent_language, consented_at)
     SELECT '${school}', b.id, '${randomUUID()}', 'online', 'Class 1', 'Child', '2020-01-01',
       'Parent', 'father', '+920000000000', '2026-12-31', 'en', now()
     FROM branches b LIMIT 1`,
  documents: () =>
    `INSERT INTO documents (tenant_id, file_id, application_id, kind)
     SELECT '${school}', f.id, a.id, 'other' FROM files f, applications a LIMIT 1`,
  students: () =>
    `INSERT INTO students (tenant_id, branch_id, student_no, name, date_of_birth)
     SELECT '${school}', b.id, '${randomUUID()}', 'Other', '2015-01-01' FROM branches b LIMIT 1`,
  guardians: () =>
    `INSERT INTO guardians (tenant_id, name, phone) VALUES ('${school}', 'Other', '+920000000000')`,
  student_guardians: () =>
    `INSERT INTO student_guardians (tenant_id, student_id, guardian_id, relation)
     SELECT '${school}', s.id, g.id, 'father' FROM students s, guardians g LIMIT 1`,
  courses: () => `INSERT INTO courses (tenant_id, name) VALUES ('${school}', '${randomUUID()}')`,
  batches: () =>
    `INSERT INTO batches (tenant_id, branch_id, course_id, academic_session_id, kind, name, capacity)
     SELECT '${school}', b.id, c.id, s.id, 'batch', '${randomUUID()}', 30
     FROM branches b, courses c, academic_sessions s LIMIT 1`,
  enrollments: () =>
    `INSERT INTO enrollments (tenant_id, student_id, batch_id, started_on)
     SELECT '${school}', s.id, b.id, '2026-01-01' FROM students s, batches b LIMIT 1`,
  jobs: () =>
    `INSERT INTO jobs (tenant_id, kind, total, created_by)
     SELECT '${school}', 'student.import', 1, m.user_id FROM memberships m LIMIT 1`,
  import_rows: () =>
    `INSERT INTO import_rows (tenant_id, job_id, row, status)
     SELECT '${school}', j.id, (random() * 100000)::int, 'invalid' FROM jobs j LIMIT 1`,
  subjects: () => `INSERT INTO subjects (tenant_id, name) VALUES ('${school}', '${randomUUID()}')`,
  course_subjects: () =>
    `INSERT INTO course_subjects (tenant_id, course_id, subject_id)
     SELECT '${school}', c.id, s.id FROM courses c, subjects s LIMIT 1`,
  batch_times: () =>
    `INSERT INTO batch_times (tenant_id, batch_id, weekday, starts_at, ends_at)
     SELECT '${school}', b.id, 1, to_char((random() * 1000)::int * interval '1 minute' + time '00:01', 'HH24:MI'), '23:59' FROM batches b LIMIT 1`,
  class_sessions: () =>
    `INSERT INTO class_sessions (tenant_id, batch_id, date, starts_at, ends_at)
     SELECT '${school}', b.id, date '2026-01-01' + (random() * 100000)::int, '09:00', '10:00' FROM batches b LIMIT 1`,
  attendance_records: () =>
    `INSERT INTO attendance_records (tenant_id, session_id, enrollment_id, status)
     SELECT '${school}', c.id, e.id, 'present' FROM class_sessions c, enrollments e
     ORDER BY c.id DESC LIMIT 1`,
  leave_requests: () =>
    `INSERT INTO leave_requests (tenant_id, student_id, from_date, to_date, reason, requested_by)
     SELECT '${school}', s.id, d, d, 'Test', m.user_id
     FROM (SELECT date '2026-01-01' + (random() * 100000)::int AS d) x, students s, memberships m LIMIT 1`,
  fee_plans: () =>
    `INSERT INTO fee_plans (tenant_id, course_id, frequency, amount_paisa, starts_on, created_by)
     SELECT '${school}', c.id, 'monthly', 250000, '2026-01-01', m.user_id
     FROM courses c, memberships m LIMIT 1`,
  fee_plan_items: () =>
    `INSERT INTO fee_plan_items (tenant_id, fee_plan_id, kind, amount_paisa)
     SELECT '${school}', p.id, 'books', 100 FROM fee_plans p LIMIT 1`,
  discounts: () =>
    `INSERT INTO discounts (tenant_id, branch_id, enrollment_id, kind, percent, reason, starts_on,
       ends_on, requested_by)
     SELECT '${school}', b.id, e.id, 'percent', 10, 'Test', '2026-01-01', '2026-12-31', m.user_id
     FROM branches b, enrollments e, memberships m LIMIT 1`,
  installments: () =>
    `INSERT INTO installments (tenant_id, enrollment_id, due_date, amount_paisa)
     SELECT '${school}', e.id, date '2026-01-01' + (random() * 100000)::int, 100
     FROM enrollments e LIMIT 1`,
  invoices: () =>
    `INSERT INTO invoices (tenant_id, branch_id, enrollment_id, invoice_no, period, due_date)
     SELECT '${school}', b.id, e.id, gen_random_uuid()::text,
       date '2026-05-01' + (floor(random() * 9000) || ' months')::interval, '2026-05-10'
     FROM branches b, enrollments e LIMIT 1`,
  invoice_items: () =>
    `INSERT INTO invoice_items (tenant_id, invoice_id, kind, amount_paisa)
     SELECT '${school}', i.id, 'fee', 100 FROM invoices i LIMIT 1`,
  advance_entries: () =>
    `INSERT INTO advance_entries (tenant_id, student_id, amount_paisa)
     SELECT '${school}', s.id, 100 FROM students s LIMIT 1`,
  payments: () =>
    `INSERT INTO payments (tenant_id, branch_id, student_id, provider, receipt_no, amount_paisa,
       paid_on, received_by)
     SELECT '${school}', b.id, s.id, 'cash', gen_random_uuid()::text, 100, '2026-05-01', m.user_id
     FROM branches b, students s, memberships m LIMIT 1`,
  payment_allocations: () =>
    `INSERT INTO payment_allocations (tenant_id, payment_id, invoice_id, amount_paisa)
     SELECT '${school}', p.id, i.id, 100 FROM payments p, invoices i LIMIT 1`,
  idempotency_keys: () =>
    `INSERT INTO idempotency_keys (tenant_id, user_id, key, operation, request_hash)
     SELECT '${school}', m.user_id, gen_random_uuid()::text, 'test', 'x' FROM memberships m LIMIT 1`,
  accounts: () =>
    `INSERT INTO accounts (tenant_id, code, name) VALUES ('${school}', 'cash', 'Cash')`,
  ledger_entries: () =>
    `INSERT INTO ledger_entries (tenant_id, branch_id, account_id, debit_paisa, credit_paisa, payment_id)
     SELECT '${school}', p.branch_id, a.id, 1, 0, p.id FROM payments p, accounts a LIMIT 1`,
  refunds: () =>
    `INSERT INTO refunds (tenant_id, branch_id, payment_id, amount_paisa, reason, requested_by)
     SELECT '${school}', branch_id, id, 1, 'Test', received_by FROM payments LIMIT 1`,
  money_checks: () =>
    `INSERT INTO money_checks (tenant_id, branch_id, day, payments_paisa, refunds_paisa,
       allocated_paisa, advance_paisa, ledger_paisa, difference_count, differences)
     SELECT '${school}', id, '2026-05-01', 0, 0, 0, 0, 0, 0, '[]' FROM branches LIMIT 1`,
  merchant_accounts: () =>
    `INSERT INTO merchant_accounts (tenant_id, gateway, mode, merchant_id, keys_sealed)
     VALUES ('${school}', 'test_gateway', 'test', '${randomUUID()}', 'x')`,
  payment_links: () =>
    `INSERT INTO payment_links (tenant_id, invoice_id, token_hash, token_sealed, expires_at, created_by)
     SELECT '${school}', i.id, gen_random_uuid()::text, 'x', now(), m.user_id
     FROM invoices i, memberships m LIMIT 1`,
  payment_attempts: () =>
    `INSERT INTO payment_attempts (tenant_id, invoice_id, merchant_account_id, provider, reference,
       amount_paisa, expires_at)
     SELECT '${school}', i.id, a.id, a.gateway, gen_random_uuid()::text, 100, now()
     FROM invoices i, merchant_accounts a LIMIT 1`,
  gateway_events: () =>
    `INSERT INTO gateway_events (tenant_id, merchant_account_id, provider, event_id, body,
       reference, status, amount_paisa)
     SELECT '${school}', a.id, a.gateway, gen_random_uuid()::text, '{}', 'x', 'paid', 100
     FROM merchant_accounts a LIMIT 1`,
  outbox_events: () =>
    `INSERT INTO outbox_events (tenant_id, queue, type, payload)
     VALUES ('${school}', 'messages', 'test.cross', '{}')`,
};

/** Tables that the demo data leaves empty. Each institute gets a row of its own. */
const ONE_EACH = [
  'files',
  'academic_sessions',
  'invitations',
  'invitation_branches',
  'applications',
  'documents',
  'students',
  'guardians',
  'student_guardians',
  'courses',
  'batches',
  'enrollments',
  'jobs',
  'import_rows',
  'subjects',
  'course_subjects',
  'batch_times',
  'class_sessions',
  'attendance_records',
  'leave_requests',
  'fee_plans',
  'fee_plan_items',
  'discounts',
  'installments',
  'invoices',
  'invoice_items',
  'advance_entries',
  'payments',
  'payment_allocations',
  'idempotency_keys',
  'accounts',
  'ledger_entries',
  'refunds',
  'money_checks',
  'merchant_accounts',
  'payment_links',
  'payment_attempts',
  'gateway_events',
];
const insertFor = (table: string, institute: string) =>
  INSERTS[table]!({ membership: '', branch: '' }).replaceAll(school, institute);

/** Runs one statement and keeps the transaction usable when the database refuses it. */
async function attempt(tx: Prisma.TransactionClient, statement: string) {
  await tx.$executeRawUnsafe('SAVEPOINT attempt');
  try {
    return { rows: await tx.$executeRawUnsafe(statement) };
  } catch (error) {
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT attempt');
    return { refused: String(error) };
  }
}

/** Both institutes are filled, then the work is done as the academy. Nothing is kept. */
async function asTheAcademy(
  work: (tx: Prisma.TransactionClient, ids: { membership: string; branch: string }) => unknown,
) {
  const rollback = new Error('rollback');
  await db
    .$transaction(
      async (tx) => {
        await seedDemoData(tx);
        const audit = (tenantId: string) =>
          tx.auditLog.create({
            data: {
              tenantId,
              actorType: 'worker',
              action: 'test.cross',
              recordType: 'test',
              recordId: tenantId,
            },
          });
        await actAs(tx, academy);
        await audit(academy);
        for (const table of ONE_EACH) await tx.$executeRawUnsafe(insertFor(table, academy));
        await actAs(tx, school);
        await audit(school);
        for (const table of ONE_EACH) await tx.$executeRawUnsafe(insertFor(table, school));
        await tx.outboxEvent.create({
          data: { tenantId: school, queue: 'messages', type: 'test.cross', payload: {} },
        });
        // The school owner has all branches, so is in no branch list yet.
        const membership = await tx.membership.findFirstOrThrow({ where: { role: 'owner' } });
        const branch = await tx.branch.findFirstOrThrow();

        await actAs(tx, academy);
        await work(tx, { membership: membership.id, branch: branch.id });
        throw rollback;
        // A busy computer needs more than the usual 5 seconds for so many rows.
      },
      { timeout: 20_000 },
    )
    .catch((error: unknown) => {
      if (error !== rollback) throw error;
    });
}

const column = (table: string) => (table === 'tenants' ? 'id' : 'tenant_id');

describe('one institute against another', () => {
  it('has a case for every table that holds institute data', async () => {
    const tables = await db.$queryRaw<{ name: string }[]>`
      SELECT 'tenants' AS name
      UNION SELECT table_name::text FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'tenant_id'`;
    expect(Object.keys(INSERTS).sort()).toEqual(tables.map((table) => table.name).sort());
  });

  it.each(Object.keys(INSERTS))('cannot read, create, change or remove in %s', async (table) => {
    await asTheAcademy(async (tx, ids) => {
      const theirs = `${column(table)} = '${school}'`;
      const count = () =>
        tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT count(*)::int AS n FROM ${table} WHERE ${theirs}`,
        );
      await actAs(tx, school);
      const [before] = await count();
      expect(before!.n).toBeGreaterThan(0);
      await actAs(tx, academy);

      expect(await count()).toEqual([{ n: 0 }]);
      expect(await attempt(tx, INSERTS[table]!(ids))).toEqual({
        refused: expect.stringMatching(/row-level security/) as string,
      });
      for (const statement of [
        `UPDATE ${table} SET ${column(table)} = ${column(table)} WHERE ${theirs}`,
        `DELETE FROM ${table} WHERE ${theirs}`,
      ]) {
        const result = await attempt(tx, statement);
        if ('refused' in result) expect(result.refused).toMatch(/permission denied/);
        else expect(result.rows).toBe(0);
      }
      // Handing an own row to the other institute is refused too.
      expect(await attempt(tx, `UPDATE ${table} SET ${column(table)} = '${school}'`)).toEqual({
        refused: expect.stringMatching(/row-level security|permission denied/) as string,
      });

      await actAs(tx, school);
      expect(await count()).toEqual([before]);
    });
  });
});
