import type { PrismaClient } from '@ims/db';
import { describe, expect, it } from 'vitest';
import { importFailed, studentImportProcessor } from './student-import.js';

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
  problems?: { code: string }[];
}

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
  const state = { failAt: -1 };
  const waiting = () => rows.filter(({ status }) => status === 'waiting');
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    $executeRaw: () => Promise.resolve(1),
    auditLog: { create: () => Promise.resolve() },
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
      count: () => Promise.resolve(students.length),
    },
    student: {
      findFirst: ({ where }: { where: { OR: [{ name: { equals: string } }] } }) =>
        Promise.resolve(students.includes(where.OR[0].name.equals) ? {} : null),
      create: ({ data }: { data: { name: string } }) => {
        if (students.length === state.failAt) return Promise.reject(new Error('database is away'));
        students.push(data.name);
        return Promise.resolve({ id: data.name });
      },
    },
    tenantSettings: { update: () => Promise.resolve({ studentNoPrefix: 'A', lastStudentNo: 1 }) },
    guardian: { findFirst: () => Promise.resolve({ id: 'g' }) },
    studentGuardian: { create: () => Promise.resolve() },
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
    run: () => studentImportProcessor(db)(event({ jobId: id })),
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

  it('is marked as failed, and goes on from there when it starts again', async () => {
    const { job, students, state, db, run } = setUp(many(30));
    state.failAt = 25;
    await expect(run()).rejects.toThrow('away');
    await importFailed(db, tenantId, id);
    expect(job).toMatchObject({ status: 'failed', done: 25 });
    state.failAt = -1;
    await run();
    expect(job).toMatchObject({ status: 'done', done: 30 });
    expect(students).toHaveLength(30);
  });

  it('does not run without a job', async () => {
    const { db, students } = setUp(['One']);
    await expect(studentImportProcessor(db)(event({}))).rejects.toThrow('not known');
    expect(students).toEqual([]);
  });
});
