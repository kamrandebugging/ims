import { Inject, Injectable } from '@nestjs/common';
import {
  type Application,
  applicationSchema,
  CONSENT_TEXTS,
  type ConsentLanguage,
} from '@ims/contracts';
import { type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { assertInBranch } from '../access/branch-scope.js';
import { FilesService } from '../files/files.service.js';
import type { Principal, RequestAccess } from '../session/principal.js';

type Row = Prisma.ApplicationGetPayload<object>;

/** Applications for the office. */
@Injectable()
export class ApplicationsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  get({ tenantId }: Principal, access: RequestAccess, id: string): Promise<Application> {
    return withInstitute(this.db, tenantId, async (tx) => {
      const row = assertInBranch(
        access,
        await tx.application.findFirst({ where: { tenantId, id } }),
      );
      return this.shown(tx, row);
    });
  }

  private async shown(tx: Prisma.TransactionClient, row: Row): Promise<Application> {
    const { tenantId, id } = row;
    const linked = await tx.document.findMany({ where: { tenantId, applicationId: id } });
    const files = await tx.file.findMany({
      where: { tenantId, id: { in: linked.map(({ fileId }) => fileId) } },
    });
    const documents = await Promise.all(
      linked.map(async ({ fileId, kind }) => ({
        fileId,
        kind,
        contentType: files.find((file) => file.id === fileId)?.contentType,
        url: await this.files.link(tenantId, fileId),
      })),
    );
    const text = CONSENT_TEXTS[row.consentVersion]![row.consentLanguage as ConsentLanguage];
    return applicationSchema.parse({
      ...row,
      createdAt: row.createdAt.toISOString(),
      student: {
        name: row.studentName,
        dateOfBirth: row.dateOfBirth.toISOString().slice(0, 10),
        gender: row.gender,
        identityLast4: row.identityLast4,
      },
      guardian: {
        name: row.guardianName,
        relation: row.guardianRelation,
        phone: row.guardianPhone,
        email: row.guardianEmail,
      },
      consent: {
        version: row.consentVersion,
        language: row.consentLanguage,
        text: text.admission,
        acceptedAt: row.consentedAt.toISOString(),
        whatsapp: { accepted: row.whatsappConsentedAt !== null, text: text.whatsapp },
      },
      documents,
    });
  }
}
