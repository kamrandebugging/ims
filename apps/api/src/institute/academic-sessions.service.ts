import { Inject, Injectable } from '@nestjs/common';
import {
  type AcademicSession,
  type AcademicSessionList,
  type AcademicSessionListQuery,
  academicSessionSchema,
  type CreateAcademicSession,
  type UpdateAcademicSession,
} from '@ims/contracts';
import { lockInstitute, type Prisma, PrismaClient, recordAudit, withInstitute } from '@ims/db';
import { LogContext } from '@ims/server';
import { assertAllBranches } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { sessionDates, sessionExists, sessionOverlaps } from './errors.js';

type Details = Omit<AcademicSession, 'id'>;

@Injectable()
export class AcademicSessionsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  /** All sessions, the old ones too: reports ask for them. */
  async list(
    { tenantId }: Principal,
    { limit, cursor }: AcademicSessionListQuery,
  ): Promise<AcademicSessionList> {
    const found = await withInstitute(this.db, tenantId, (tx) =>
      tx.academicSession.findMany({
        where: { tenantId, ...(cursor && { id: { gt: cursor } }) },
        orderBy: { id: 'asc' },
        take: limit + 1,
      }),
    );
    const data = found.slice(0, limit).map(shown);
    const hasMore = found.length > limit;
    return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
  }

  create(principal: Principal, access: RequestAccess, input: CreateAcademicSession) {
    return this.change(principal, access, async (tx, all) => {
      const details = { ...input, isCurrent: input.isCurrent === true || all.length === 0 };
      check(details, all);
      if (details.isCurrent) await this.endCurrent(tx, principal, all);
      const created = shown(
        await tx.academicSession.create({
          data: { ...stored(details), tenantId: principal.tenantId },
        }),
      );
      await this.audit(tx, principal, 'academic_session.create', created);
      return created;
    });
  }

  update(principal: Principal, access: RequestAccess, id: string, input: UpdateAcademicSession) {
    return this.change(principal, access, async (tx, all) => {
      const before = all.find((session) => session.id === id);
      if (!before) throw notFound();
      const others = all.filter((session) => session !== before);
      const details = { ...before, ...input };
      check(details, others);

      if (details.isCurrent && !before.isCurrent) await this.endCurrent(tx, principal, others);
      const { tenantId } = principal;
      const updated = shown(
        await tx.academicSession.update({
          where: { tenantId_id: { tenantId, id } },
          data: stored(details),
        }),
      );
      await this.audit(tx, principal, 'academic_session.update', updated, before);
      return updated;
    });
  }

  /** The rules cover all sessions of the institute, so changes wait for each other. */
  private change(
    { tenantId }: Principal,
    access: RequestAccess,
    work: (tx: Prisma.TransactionClient, all: AcademicSession[]) => Promise<AcademicSession>,
  ): Promise<AcademicSession> {
    assertAllBranches(access);
    return withInstitute(this.db, tenantId, async (tx) => {
      await lockInstitute(tx, tenantId);
      return work(tx, (await tx.academicSession.findMany({ where: { tenantId } })).map(shown));
    });
  }

  private async endCurrent(
    tx: Prisma.TransactionClient,
    principal: Principal,
    all: AcademicSession[],
  ): Promise<void> {
    const current = all.find((session) => session.isCurrent);
    if (!current) return;
    const { tenantId } = principal;
    const data = { isCurrent: false };
    await tx.academicSession.update({ where: { tenantId_id: { tenantId, id: current.id } }, data });
    const after = { ...current, ...data };
    await this.audit(tx, principal, 'academic_session.update', after, current);
  }

  private audit(
    tx: Prisma.TransactionClient,
    { tenantId, userId }: Principal,
    action: string,
    after: AcademicSession,
    before?: AcademicSession,
  ) {
    return recordAudit(tx, {
      tenantId,
      actor: { type: 'user', userId },
      action,
      recordType: 'academic_session',
      recordId: after.id,
      ...(before && { before }),
      after,
      requestId: this.logs.requestId(),
    });
  }
}

/** Dates of the form 2027-04-01 are in order as text. */
function check(details: Details, others: AcademicSession[]): void {
  if (details.endDate <= details.startDate) throw sessionDates();
  const name = details.name.toLowerCase();
  if (others.some((other) => other.name.toLowerCase() === name)) throw sessionExists();
  if (others.some((o) => o.startDate <= details.endDate && details.startDate <= o.endDate)) {
    throw sessionOverlaps();
  }
}

const day = (date: Date) => date.toISOString().slice(0, 10);

const shown = (row: { startDate: Date; endDate: Date }): AcademicSession =>
  academicSessionSchema.parse({ ...row, startDate: day(row.startDate), endDate: day(row.endDate) });

const stored = ({ name, startDate, endDate, isCurrent }: Details) => ({
  name,
  isCurrent,
  startDate: new Date(startDate),
  endDate: new Date(endDate),
});
