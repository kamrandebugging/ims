import { Inject, Injectable } from '@nestjs/common';
import type { ApplicationReceived, PublicApplication } from '@ims/contracts';
import { findFeatures, findInstituteBySlug, PrismaClient, withInstitute } from '@ims/db';
import { notFound } from '../auth/errors.js';
import { Keys } from '../auth/keys.js';
import { assertOpenBranch, storedApplication } from './new-application.js';

/** The admission form of one institute, for anybody with its web address. */
@Injectable()
export class PublicFormService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(Keys) private readonly keys: Keys,
  ) {}

  async submit(slug: string, form: PublicApplication): Promise<ApplicationReceived> {
    const tenantId = await this.instituteOf(slug);
    const data = storedApplication(form, this.keys.identity);
    return withInstitute(this.db, tenantId, async (tx) => {
      await assertOpenBranch(tx, tenantId, form.branchId);
      const { reference } = await tx.application.create({
        data: { ...data, tenantId, source: 'online' },
      });
      return { status: 'received', reference };
    });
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
