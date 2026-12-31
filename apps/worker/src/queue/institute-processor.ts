import { type JobData, jobSchema } from '@ims/contracts';
import { type Prisma, type PrismaClient, withInstitute } from '@ims/db';
import { type Job, UnrecoverableError } from 'bullmq';

export interface InstituteJob {
  data: JobData;
  /** Runs database work as the job's institute. */
  run<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
    options?: { timeout: number },
  ): Promise<T>;
}

/** Every job handler is built with this, so no job runs without its institute. */
export const instituteProcessor =
  (db: PrismaClient, handle: (job: InstituteJob) => Promise<void>) =>
  async (job: Pick<Job, 'data'>): Promise<void> => {
    const parsed = jobSchema.safeParse(job.data);
    if (!parsed.success) {
      // Retrying cannot repair the data.
      throw new UnrecoverableError('The job has no valid institute or data, so it never runs.');
    }
    const { data } = parsed;
    await handle({ data, run: (work, options) => withInstitute(db, data.tenantId, work, options) });
  };
