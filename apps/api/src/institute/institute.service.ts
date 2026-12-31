import { Inject, Injectable } from '@nestjs/common';
import {
  type Institute,
  instituteSchema,
  settingsSchema,
  type UpdateInstitute,
} from '@ims/contracts';
import { lockInstitute, type Prisma, PrismaClient, recordAudit, withInstitute } from '@ims/db';
import { LogContext } from '@ims/server';
import { assertAllBranches } from '../access/branch-scope.js';
import { FilesService } from '../files/files.service.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { dueBeforeInvoice } from './errors.js';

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
    { name, logoFileId, settings }: UpdateInstitute,
  ): Promise<Institute> {
    assertAllBranches(access);
    return withInstitute(this.db, tenantId, async (tx) => {
      await lockInstitute(tx, tenantId);
      const before = await this.stored(tx, tenantId);
      if (logoFileId) await this.files.assertReady(tx, tenantId, logoFileId, 'logo');

      if (name !== undefined) await tx.tenant.update({ where: { id: tenantId }, data: { name } });
      if (logoFileId !== undefined || settings) {
        const { invoiceDay, dueDay } = { ...before, ...settings };
        if (dueDay < invoiceDay) throw dueBeforeInvoice();
        await tx.tenantSettings.update({
          where: { tenantId },
          data: { ...settings, ...(logoFileId !== undefined && { logoFileId }) },
        });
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
    return instituteSchema.parse({
      ...tenant,
      logoUrl: await this.files.logoUrl(tx, tenantId),
      settings: await this.settings(tx, tenantId),
    });
  }

  /** What an owner can change, for the audit log. */
  private async stored(tx: Prisma.TransactionClient, tenantId: string) {
    const { name } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const { logoFileId } = await tx.tenantSettings.findUniqueOrThrow({ where: { tenantId } });
    return { name, logoFileId, ...(await this.settings(tx, tenantId)) };
  }

  private async settings(tx: Prisma.TransactionClient, tenantId: string) {
    const row = await tx.tenantSettings.findUniqueOrThrow({ where: { tenantId } });
    // The limit of a late fee is far below the largest exact number.
    const lateFeePaisa = row.lateFeePaisa === null ? null : Number(row.lateFeePaisa);
    return settingsSchema.parse({ ...row, lateFeePaisa });
  }
}
