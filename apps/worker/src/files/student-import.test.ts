import type { PrismaClient } from '@ims/db';
import { describe, expect, it } from 'vitest';
import { UnrecoverableError } from 'bullmq';
import { importGivenUp } from './student-import.js';
import { documentProcessor } from './unused-files.js';

const id = '01900000-0000-7000-8000-000000000001';
const tenantId = '01900000-0000-7000-8000-000000000002';
const batchId = '01900000-0000-7000-8000-000000000003';
const event = (payload: object) => ({
  data: { eventId: id, tenantId, type: 'student.import', payload },
});

interface Row {
  row: number;
  status: string;
  data: object | null;
  problems?: { code: string; reason?: string }[];
}

const unused = () => Promise.reject(new Error('not for an import'));
const processor = (db: PrismaClient) =>
  documentProcessor(
    db,
    { remove: () => Promise.resolve(), read: unused, write: unused },
    { print: unused },
  );

/** Keeps the job, its rows and the names of the students in memory. */
function setUp(names: string[], capacity = 100) {
  const job = { id, status: 'waiting', branchId: 'b', done: 0 };
  const rows: Row[] = names.map((name, row) => ({
    row,
    status: 'waiting',
    data: {
      student: { name, dateOfBirth: '2015-01-01', gender: null, address: null },
      guardian: { name: 'Parent', relation: 'father', phone: '+920000000000', email: null },
      batchId,
    },
  }));
  const students: string[] = [];
  const state = { failAt: -1, family: false, born: true, own: 0 };
  const waiting = () => rows.filter(({ status }) => status === 'waiting');
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    $executeRaw: () => Promise.resolve(1),
    auditLog: { create: () => Promise.resolve({ id: 'a' }) },
    job: {
      updateMany: ({ where, data }: { where: { status?: { in: string[] } }; data: object }) => {
        if (!where.status || where.status.in.includes(job.status)) Object.assign(job, data);
        return Promise.resolve();
      },
      findFirst: () => Promise.resolve(job.status === 'running' ? { ...job } : null),
    },
    importRow: {
      findMany: ({ take }: { take: number }) => Promise.resolve(waiting().slice(0, take)),
      updateMany: ({ where, data }: { where: { row: number }; data: object }) =>
        Promise.resolve(Object.assign(rows[where.row]!, data)),
      count: ({ where }: { where: { studentId?: object } }) =>
        Promise.resolve(where.studentId ? state.own : students.length),
    },
    student: {
      findMany: () => Promise.resolve(state.born ? [{ id: 'old' }] : []),
      findFirst: ({ where }: { where: { OR: [{ name: { equals: string } }] } }) =>
        Promise.resolve(students.includes(where.OR[0].name.equals) ? {} : null),
      create: ({ data }: { data: { name: string } }) => {
        if (students.length === state.failAt) return Promise.reject(new Error('database is away'));
        students.push(data.name);
        return Promise.resolve({ id: data.name });
      },
    },
    tenantSettings: { update: () => Promise.resolve({ studentNoPrefix: 'A', lastStudentNo: 1 }) },
    guardian: {
      findFirst: () => Promise.resolve({ id: 'g' }),
      findMany: () => Promise.resolve(state.family ? [{ id: 'g' }] : []),
    },
    studentGuardian: {
      create: () => Promise.resolve(),
      findMany: () => Promise.resolve([{ studentId: 'old' }]),
    },
    batch: { findUniqueOrThrow: () => Promise.resolve({ capacity }) },
    enrollment: { count: () => Promise.resolve(students.length), create: () => Promise.resolve() },
  };
  const db = {
    $transaction: (work: (t: typeof tx) => unknown) => work(tx),
  } as unknown as PrismaClient;
  return {
    job,
    rows,
    students,
    state,
    db,
    run: () => processor(db)(event({ jobId: id })),
  };
}
const many = (count: number) => Array.from({ length: count }, (_, i) => `Child ${i}`);

describe('an import of students', () => {
  it('adds every row in groups, and a second run adds nobody', async () => {
    const { job, rows, students, run } = setUp(many(50));
    await run();
    expect(job).toMatchObject({ status: 'done', done: 50 });
    expect(students).toHaveLength(50);
    expect(rows.every(({ status }) => status === 'imported')).toBe(true);
    await run();
    expect(students).toHaveLength(50);
  });

  it('skips a student who came in the meantime, and a full batch', async () => {
    const { rows, students, run } = setUp(['One', 'One', 'Two', 'Three'], 2);
    await run();
    expect(students).toEqual(['One', 'Two']);
    expect(rows.map(({ problems }) => problems?.[0]?.code)).toEqual([
      undefined,
      'already_here',
      undefined,
      'batch_full',
    ]);
  });

  it('leaves out a child who may be here since the check, until a person has answered', async () => {
    const { rows, students, state, run } = setUp(['One', 'Two']);
    state.family = true;
    Object.assign(rows[1]!.data!, { otherChild: true });
    await run();
    expect(students).toEqual(['Two']);
    expect(rows[0]!.problems?.[0]).toMatchObject({ code: 'already_here', reason: 'maybe_here' });
  });

  it.each([
    ['a brother or sister with another birth date', { born: false }],
    ['a twin from the same file', { own: 1 }],
  ])('adds %s', async (_, different) => {
    const { students, state, run } = setUp(['One']);
    Object.assign(state, { family: true }, different);
    await run();
    expect(students).toEqual(['One']);
  });

  it('is marked as failed, and goes on from there when it starts again', async () => {
    const { job, students, state, db, run } = setUp(many(30));
    state.failAt = 25;
    await expect(run()).rejects.toThrow('away');
    const failed = (attemptsMade: number, error = new Error('away')) =>
      importGivenUp(db, { ...event({ jobId: id }), attemptsMade, opts: { attempts: 3 } }, error);
    await failed(2);
    expect(job.status).toBe('running');
    await failed(3);
    expect(job).toMatchObject({ status: 'failed', done: 25 });
    state.failAt = -1;
    await run();
    expect(job).toMatchObject({ status: 'done', done: 30 });
    expect(students).toHaveLength(30);
  });

  it('does not run without a job', async () => {
    const { db, students } = setUp(['One']);
    await expect(processor(db)(event({}))).rejects.toThrow('not known');
    expect(students).toEqual([]);
  });

  it('stops at once for an error that a retry cannot repair', async () => {
    const { db, job } = setUp(['One']);
    const error = new UnrecoverableError('broken');
    const other = {
      data: { ...event({ jobId: id }).data, type: 'other' },
      attemptsMade: 1,
      opts: {},
    };
    await importGivenUp(db, other, error);
    await importGivenUp(db, { data: {}, attemptsMade: 1, opts: {} }, error);
    expect(job.status).toBe('waiting');
    await importGivenUp(db, { ...event({ jobId: id }), attemptsMade: 1, opts: {} }, error);
    expect(job.status).toBe('failed');
  });
});
