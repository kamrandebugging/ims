import type { PrismaClient } from '@ims/db';
import { describe, expect, it } from 'vitest';
import { unusedFileProcessor } from './unused-files.js';

const id = '01900000-0000-7000-8000-000000000001';
const tenantId = '01900000-0000-7000-8000-000000000002';
const job = (type: string, payload: object) => ({
  data: { eventId: id, tenantId, type, payload },
});

function setUp(status: string) {
  const file = { status };
  const removed: string[] = [];
  let failures = 0;
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    file: {
      updateMany: ({ where }: { where: { status: { in: string[] } } }) => {
        if (where.status.in.includes(file.status)) file.status = 'removed';
        return Promise.resolve();
      },
      findFirst: () => Promise.resolve(file.status === 'removed' ? file : null),
    },
  };
  const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };
  const storage = {
    remove: (key: string) => {
      if (failures-- > 0) return Promise.reject(new Error('storage is away'));
      removed.push(key);
      return Promise.resolve();
    },
  };
  const run = unusedFileProcessor(db as unknown as PrismaClient, storage);
  return { file, removed, run, failOnce: () => (failures = 1) };
}
const KEYS = [`uploads/${tenantId}/${id}`, `files/${tenantId}/${id}`];

describe('a document that was uploaded a day ago', () => {
  it.each(['pending', 'ready', 'refused'])('is removed while it is %s', async (status) => {
    const { file, removed, run } = setUp(status);
    await run(job('file.remove_if_unused', { fileId: id }));
    expect(file.status).toBe('removed');
    expect(removed).toEqual(KEYS);
  });

  it('stays when an application has it', async () => {
    const { file, removed, run } = setUp('linked');
    await run(job('file.remove_if_unused', { fileId: id }));
    expect(file.status).toBe('linked');
    expect(removed).toEqual([]);
  });

  it('is removed by the retry after storage failed', async () => {
    const { removed, run, failOnce } = setUp('ready');
    failOnce();
    await expect(run(job('file.remove_if_unused', { fileId: id }))).rejects.toThrow('away');
    await run(job('file.remove_if_unused', { fileId: id }));
    expect(removed).toEqual(KEYS);
  });

  it('is not touched by a job that is not understood', async () => {
    const { removed, run } = setUp('ready');
    for (const wrong of [job('other', { fileId: id }), job('file.remove_if_unused', {})]) {
      await expect(run(wrong)).rejects.toThrow('not known');
    }
    expect(removed).toEqual([]);
  });
});
