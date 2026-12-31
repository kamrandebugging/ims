import { Inject, Injectable } from '@nestjs/common';
import { type Institute, instituteSchema, type UpdateInstitute } from '@ims/contracts';
import { lockInstitute, type Prisma, PrismaClient, recordAudit, withInstitute } from '@ims/db';
import { LogContext } from '@ims/server';
import { assertAllBranches } from '../access/branch-scope.js';
import { FilesService } from '../files/files.service.js';
import type { Principal, RequestAccess } from '../session/principal.js';

@Injectable()
export class InstituteService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  get({ tenantId }: Principal): Promise<Institute> {
    return withInstitute(this.db, tenantId, (tx) => this.read(tx, tenantId));
  }

  async update(
    { tenantId, userId }: Principal,
    access: RequestAccess,
    { name, logoFileId }: UpdateInstitute,
  ): Promise<Institute> {
    assertAllBranches(access);
    return withInstitute(this.db, tenantId, async (tx) => {
      await lockInstitute(tx, tenantId);
      const before = await this.stored(tx, tenantId);
      if (logoFileId) await this.files.assertReady(tx, tenantId, logoFileId, 'logo');

      if (name !== undefined) await tx.tenant.update({ where: { id: tenantId }, data: { name } });
      if (logoFileId !== undefined) {
        await tx.tenantSettings.update({ where: { tenantId }, data: { logoFileId } });
      }
      await recordAudit(tx, {
        tenantId,
        actor: { type: 'user', userId },
        action: 'institute.update',
        recordType: 'institute',
        recordId: tenantId,
        before,
        after: await this.stored(tx, tenantId),
        requestId: this.logs.requestId(),
      });
      return this.read(tx, tenantId);
    });
  }

  private async read(tx: Prisma.TransactionClient, tenantId: string): Promise<Institute> {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    return instituteSchema.parse({ ...tenant, logoUrl: await this.files.logoUrl(tx, tenantId) });
  }

  /** What an owner can change, for the audit log. */
  private async stored(tx: Prisma.TransactionClient, tenantId: string) {
    const { name } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const { logoFileId } = await tx.tenantSettings.findUniqueOrThrow({ where: { tenantId } });
    return { name, logoFileId };
  }
}
