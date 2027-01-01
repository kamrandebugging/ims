import { Controller, Get, Header, Inject, Injectable, Module, Param } from '@nestjs/common';
import { ApiCookieAuth, ApiOkResponse } from '@nestjs/swagger';
import { importProblemSchema, type JobProgress, jobProgressSchema } from '@ims/contracts';
import { PrismaClient, withInstitute } from '@ims/db';
import { z } from 'zod';
import { canSee } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import { AuthModule } from '../auth/auth.module.js';
import { CurrentAccess, CurrentPrincipal, RequirePermission } from '../session/decorators.js';
import type { Principal, RequestAccess } from '../session/principal.js';

@Injectable()
export class JobsService {
  constructor(@Inject(PrismaClient) private readonly db: PrismaClient) {}

  progress({ tenantId }: Principal, access: RequestAccess, id: string): Promise<JobProgress> {
    return withInstitute(this.db, tenantId, async (tx) => {
      const job = await tx.job.findFirst({ where: { tenantId, id, kind: 'student.import' } });
      // Work for the whole institute is for people who see all of it.
      const open = job?.branchId ? canSee(access, job.branchId) : access.allBranches;
      if (!job || !open) throw notFound();
      const rows = await tx.importRow.findMany({
        where: { tenantId, jobId: id },
        select: { row: true, status: true, problems: true },
      });
      const count = (which: string) => rows.filter(({ status }) => status === which).length;
      return jobProgressSchema.parse({
        ...job,
        createdAt: job.createdAt.toISOString(),
        finishedAt: job.finishedAt?.toISOString() ?? null,
        result: {
          imported: count('imported'),
          skipped: count('skipped'),
          invalid: count('invalid'),
          problems: rows
            .sort((a, b) => a.row - b.row)
            .flatMap(({ problems }) => z.array(importProblemSchema).parse(problems)),
        },
      });
    });
  }
}

@Controller('jobs')
@ApiCookieAuth()
export class JobsController {
  constructor(@Inject(JobsService) private readonly jobs: JobsService) {}

  @Get(':id')
  @RequirePermission('student.manage')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: jobProgressSchema })
  progress(
    @Param('id', { schema: z.uuid() }) id: string,
    @CurrentPrincipal() principal: Principal,
    @CurrentAccess() access: RequestAccess,
  ) {
    return this.jobs.progress(principal, access, id);
  }
}

/** Background work that a person follows on the screen. */
@Module({ imports: [AuthModule], controllers: [JobsController], providers: [JobsService] })
export class JobsModule {}
