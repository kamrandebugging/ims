import type { PrismaClient } from '@ims/db';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { instituteProcessor } from './institute-processor.js';

const data = {
  eventId: '0190b0f4-7c3a-7e51-9a1f-2b3c4d5e6f70',
  tenantId: '0190b0f4-7c3a-7e51-9a1f-2b3c4d5e6f71',
  type: 'student.absent',
  payload: {},
};

describe('a job handler', () => {
  it('can reach the database only as the institute of the job', async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([]) };
    const db = {
      $transaction: (work: (client: typeof tx) => unknown) => work(tx),
    } as unknown as PrismaClient;

    await instituteProcessor(db, async (job) => {
      expect(job.data).toEqual(data);
      await job.run(() => Promise.resolve());
    })({ data });

    expect(tx.$queryRaw.mock.calls[0]).toContain(data.tenantId);
  });

  it.each([
    ['no institute', { ...data, tenantId: undefined }],
    ['an empty institute', { ...data, tenantId: '' }],
    ['nothing at all', undefined],
  ])('never runs a job with %s', async (_, wrong) => {
    const handle = vi.fn();
    const run = instituteProcessor({} as PrismaClient, handle)({ data: wrong });

    await expect(run).rejects.toThrow(UnrecoverableError);
    expect(handle).not.toHaveBeenCalled();
  });
});
