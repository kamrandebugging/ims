import { Inject, Injectable } from '@nestjs/common';
import {
  type ApplicationReceived,
  CONSENT_TEXTS,
  CURRENT_CONSENT,
  type DocumentUpload,
  type FileInfo,
  type PublicApplication,
  type PublicForm,
  publicFormSchema,
  type PublicFormQuery,
  type UploadLink,
} from '@ims/contracts';
import {
  findFeatures,
  findInstituteBySlug,
  lockInstitute,
  PrismaClient,
  withInstitute,
} from '@ims/db';
import { keyedHash } from '@ims/server';
import { notFound } from '../auth/errors.js';
import { Keys } from '../auth/keys.js';
import { LIMITS, RateLimiter } from '../auth/rate-limiter.js';
import { FilesService } from '../files/files.service.js';
import {
  assertMayStoreIdentity,
  assertOpenBranch,
  attachDocuments,
  storedApplication,
} from './new-application.js';

/** The same form again in this time is a double tap or a page that was sent again. */
const SAME_FORM_HOURS = 24;

/** The admission form of one institute, for anybody with its web address. */
@Injectable()
export class PublicFormService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Keys) private readonly keys: Keys,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  async show(slug: string, { language }: PublicFormQuery): Promise<PublicForm> {
    const tenantId = await this.instituteOf(slug);
    return withInstitute(this.db, tenantId, async (tx) => {
      const { name, type } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      return publicFormSchema.parse({
        institute: { name, type, logoUrl: await this.files.logoUrl(tx, tenantId) },
        branches: await tx.branch.findMany({
          where: { tenantId, status: 'active' },
          orderBy: { id: 'asc' },
        }),
        collectIdentity: (await tx.tenantSettings.findUnique({ where: { tenantId } }))
          ?.collectIdentity,
        consent: {
          version: CURRENT_CONSENT,
          language,
          ...CONSENT_TEXTS[CURRENT_CONSENT]![language],
        },
      });
    });
  }

  async submit(
    slug: string,
    form: PublicApplication,
    address: string,
  ): Promise<ApplicationReceived> {
    await this.limiter.attempt(LIMITS.applicationAddress, address);
    const tenantId = await this.instituteOf(slug);
    const data = storedApplication(form, this.keys.identity);
    const formHash = keyedHash(this.keys.identity, JSON.stringify(form));
    return withInstitute(this.db, tenantId, async (tx) => {
      // The second of two taps waits here, and then finds the first.
      await lockInstitute(tx, tenantId);
      const since = new Date(Date.now() - SAME_FORM_HOURS * 3_600_000);
      const same = await tx.application.findFirst({
        where: { tenantId, formHash, createdAt: { gt: since } },
      });
      if (same) return { status: 'received', reference: same.reference };

      await assertOpenBranch(tx, tenantId, form.branchId);
      await assertMayStoreIdentity(tx, tenantId, form.student.identityNumber);
      const { id, reference } = await tx.application.create({
        data: { ...data, tenantId, formHash, source: 'online' },
      });
      await attachDocuments(tx, tenantId, { applicationId: id }, form.documents);
      return { status: 'received', reference };
    });
  }

  /** A link for one document. It says nothing about files that exist. */
  async requestDocument(slug: string, input: DocumentUpload, address: string): Promise<UploadLink> {
    await this.limiter.attempt(LIMITS.documentAddress, address);
    return this.files.requestDocument(await this.instituteOf(slug), input);
  }

  async completeDocument(slug: string, id: string): Promise<FileInfo> {
    return this.files.completeDocument(await this.instituteOf(slug), id);
  }

  /** Unknown, closed and without admissions look the same from outside. */
  private async instituteOf(slug: string): Promise<string> {
    const tenantId = await findInstituteBySlug(this.db, slug);
    if (!tenantId) throw notFound();
    const { features } = await withInstitute(this.db, tenantId, (tx) => findFeatures(tx, tenantId));
    if (!features.includes('admissions')) throw notFound();
    return tenantId;
  }
}
