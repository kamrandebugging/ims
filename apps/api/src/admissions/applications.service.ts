import { Inject, Injectable } from '@nestjs/common';
import {
  type Application,
  type ApplicationList,
  type ApplicationListQuery,
  applicationSchema,
  applicationSummarySchema,
  CONSENT_TEXTS,
  type ConsentLanguage,
  type OfficeApplication,
} from '@ims/contracts';
import { type Prisma, PrismaClient, recordAudit, withInstitute } from '@ims/db';
import { LogContext } from '@ims/server';
import { assertInBranch, branchScope } from '../access/branch-scope.js';
import { Keys } from '../auth/keys.js';
import { FilesService } from '../files/files.service.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { findDuplicates } from './duplicates.js';
import { assertOpenBranch, attachDocuments, storedApplication } from './new-application.js';

type Row = Prisma.ApplicationGetPayload<object>;

/** Applications for the office. */
@Injectable()
export class ApplicationsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(Keys) private readonly keys: Keys,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  /** Online and office applications together, the newest first. */
  list(
    { tenantId }: Principal,
    access: RequestAccess,
    query: ApplicationListQuery,
  ): Promise<ApplicationList> {
    const { limit, cursor, status, source, course, from, to, search } = query;
    return withInstitute(this.db, tenantId, async (tx) => {
      const branchId = await branchScope(tx, access, query.branch_id);
      const found = await tx.application.findMany({
        where: {
          tenantId,
          ...(branchId && { branchId }),
          ...(status && { status }),
          ...(source && { source }),
          ...(course && { course: { equals: course, mode: 'insensitive' } }),
          ...((from ?? to) && {
            createdAt: { ...(from && { gte: dayStart(from) }), ...(to && { lt: dayEnd(to) }) },
          }),
          ...(search && { OR: searchIn(search) }),
          ...(cursor && { id: { lt: cursor } }),
        },
        // Ids of version 7 are in the order of creation.
        orderBy: { id: 'desc' },
        take: limit + 1,
      });
      const data = found
        .slice(0, limit)
        .map((row) =>
          applicationSummarySchema.parse({ ...row, createdAt: row.createdAt.toISOString() }),
        );
      const hasMore = found.length > limit;
      return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
    });
  }

  /** For a parent who is in the office or on the phone. */
  create(
    { tenantId, userId }: Principal,
    access: RequestAccess,
    form: OfficeApplication,
  ): Promise<Application> {
    const data = storedApplication(form, this.keys.identity);
    return withInstitute(this.db, tenantId, async (tx) => {
      assertInBranch(access, form);
      await assertOpenBranch(tx, tenantId, form.branchId);
      const row = await tx.application.create({
        data: {
          ...data,
          tenantId,
          source: 'office',
          enteredBy: userId,
          consentMethod: form.consent.method,
        },
      });
      await attachDocuments(tx, tenantId, row.id, form.documents);
      const { reference, branchId, course, consentMethod } = row;
      await recordAudit(tx, {
        tenantId,
        actor: { type: 'user', userId },
        action: 'application.create',
        recordType: 'application',
        recordId: row.id,
        after: { reference, branchId, course, consentMethod },
        requestId: this.logs.requestId(),
      });
      return this.shown(tx, access, row);
    });
  }

  get({ tenantId }: Principal, access: RequestAccess, id: string): Promise<Application> {
    return withInstitute(this.db, tenantId, async (tx) => {
      const row = assertInBranch(
        access,
        await tx.application.findFirst({ where: { tenantId, id } }),
      );
      return this.shown(tx, access, row);
    });
  }

  private async shown(
    tx: Prisma.TransactionClient,
    access: RequestAccess,
    row: Row,
  ): Promise<Application> {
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
    const nameOf = async (userId: string | null) =>
      userId && (await tx.user.findUnique({ where: { id: userId } }))?.name;
    const student = await tx.student.findFirst({ where: { tenantId, applicationId: id } });
    const text = CONSENT_TEXTS[row.consentVersion]![row.consentLanguage as ConsentLanguage];
    return applicationSchema.parse({
      ...row,
      createdAt: row.createdAt.toISOString(),
      enteredBy: await nameOf(row.enteredBy),
      duplicates: row.status === 'new' ? await findDuplicates(tx, access, row) : null,
      decision: row.decidedAt && {
        by: await nameOf(row.decidedBy),
        at: row.decidedAt.toISOString(),
        reason: row.rejectionReason,
        student: student && { id: student.id, studentNo: student.studentNo },
      },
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
        method: row.consentMethod,
        whatsapp: { accepted: row.whatsappConsentedAt !== null, text: text.whatsapp },
      },
      documents,
    });
  }
}

/** A day in Pakistan, which has no summer time. */
const dayStart = (day: string) => new Date(`${day}T00:00:00+05:00`);
const dayEnd = (day: string) => new Date(dayStart(day).getTime() + 24 * 3_600_000);

function searchIn(text: string): Prisma.ApplicationWhereInput[] {
  // Without this, "%" and "_" would match anything.
  const contains = text.replace(/[\\%_]/g, '\\$&');
  const digits = text.replace(/\D/g, '').replace(/^(0092|92|0)/, '');
  return [
    { studentName: { contains, mode: 'insensitive' } },
    { guardianName: { contains, mode: 'insensitive' } },
    { reference: text.toUpperCase() },
    // Any way of writing the number finds it.
    ...(digits.length >= 4 ? [{ guardianPhone: { contains: digits } }] : []),
  ];
}
