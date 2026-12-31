import { Inject, Injectable } from '@nestjs/common';
import {
  type Course,
  type CourseList,
  courseSchema,
  type CreateCourse,
  type CreateSubject,
  type Subject,
  type SubjectList,
  subjectSchema,
  type TeachingListQuery,
  type UpdateCourse,
  type UpdateSubject,
} from '@ims/contracts';
import { lockInstitute, type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { assertAllBranches } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { AuditTrail } from './audit-trail.js';
import { nameTaken, subjectUnknown } from './errors.js';

type Transaction = Prisma.TransactionClient;
type Row = Prisma.CourseGetPayload<object>;

/** Courses and subjects belong to the whole institute. Nothing is deleted: old records need it. */
@Injectable()
export class CoursesService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  list({ tenantId }: Principal, query: TeachingListQuery): Promise<CourseList> {
    return withInstitute(this.db, tenantId, async (tx) => {
      const rows = await tx.course.findMany({
        where: { tenantId, ...query },
        orderBy: { id: 'asc' },
      });
      return { data: await this.shown(tx, tenantId, rows) };
    });
  }

  listSubjects({ tenantId }: Principal, query: TeachingListQuery): Promise<SubjectList> {
    return withInstitute(this.db, tenantId, async (tx) => {
      const rows = await tx.subject.findMany({
        where: { tenantId, ...query },
        orderBy: { id: 'asc' },
      });
      return { data: rows.map((row) => subjectSchema.parse(row)) };
    });
  }

  create(
    principal: Principal,
    access: RequestAccess,
    { name, subjectIds }: CreateCourse,
  ): Promise<Course> {
    const { tenantId } = principal;
    return this.write(principal, access, async (tx) => {
      const row = await tx.course.create({ data: { tenantId, name } });
      await this.setSubjects(tx, tenantId, row.id, [], subjectIds);
      const [course] = await this.shown(tx, tenantId, [row]);
      await this.audit.record(tx, principal, 'course.create', row.id, { name, subjectIds });
      return course!;
    });
  }

  update(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { subjectIds, ...change }: UpdateCourse,
  ): Promise<Course> {
    const { tenantId } = principal;
    return this.write(principal, access, async (tx) => {
      const found = await tx.course.findFirst({ where: { tenantId, id } });
      if (!found) throw notFound();
      const [before] = await this.shown(tx, tenantId, [found]);
      if (subjectIds) {
        const linked = before!.subjects.map((subject) => subject.id);
        await this.setSubjects(tx, tenantId, id, linked, subjectIds);
      }
      const row = await tx.course.update({
        where: { tenantId_id: { tenantId, id } },
        data: change,
      });
      const [course] = await this.shown(tx, tenantId, [row]);
      await this.audit.record(tx, principal, 'course.update', id, course!, before);
      return course!;
    });
  }

  createSubject(
    principal: Principal,
    access: RequestAccess,
    { name }: CreateSubject,
  ): Promise<Subject> {
    const { tenantId } = principal;
    return this.write(principal, access, async (tx) => {
      const subject = subjectSchema.parse(await tx.subject.create({ data: { tenantId, name } }));
      await this.audit.record(tx, principal, 'subject.create', subject.id, subject);
      return subject;
    });
  }

  updateSubject(
    principal: Principal,
    access: RequestAccess,
    id: string,
    data: UpdateSubject,
  ): Promise<Subject> {
    const { tenantId } = principal;
    return this.write(principal, access, async (tx) => {
      const found = await tx.subject.findFirst({ where: { tenantId, id } });
      if (!found) throw notFound();
      const before = subjectSchema.parse(found);
      const subject = subjectSchema.parse(
        await tx.subject.update({ where: { tenantId_id: { tenantId, id } }, data }),
      );
      await this.audit.record(tx, principal, 'subject.update', id, subject, before);
      return subject;
    });
  }

  /** An inactive subject can stay with a course, but no course gets it anew. */
  private async setSubjects(
    tx: Transaction,
    tenantId: string,
    courseId: string,
    linked: string[],
    wanted: string[],
  ): Promise<void> {
    const added = wanted.filter((id) => !linked.includes(id));
    const removed = linked.filter((id) => !wanted.includes(id));
    const known = await tx.subject.findMany({
      where: { tenantId, id: { in: added }, status: 'active' },
    });
    if (known.length < added.length) throw subjectUnknown();
    await tx.courseSubject.deleteMany({
      where: { tenantId, courseId, subjectId: { in: removed } },
    });
    await tx.courseSubject.createMany({
      data: added.map((subjectId) => ({ tenantId, courseId, subjectId })),
    });
  }

  private async shown(tx: Transaction, tenantId: string, rows: Row[]): Promise<Course[]> {
    const links = await tx.courseSubject.findMany({
      where: { tenantId, courseId: { in: rows.map(({ id }) => id) } },
    });
    const subjects = await tx.subject.findMany({
      where: { tenantId, id: { in: links.map(({ subjectId }) => subjectId) } },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => {
      const own = links.filter(({ courseId }) => courseId === row.id);
      return courseSchema.parse({
        ...row,
        subjects: subjects.filter(({ id }) => own.some(({ subjectId }) => subjectId === id)),
      });
    });
  }

  private async write<T>(
    { tenantId }: Principal,
    access: RequestAccess,
    work: (tx: Transaction) => Promise<T>,
  ): Promise<T> {
    assertAllBranches(access);
    try {
      return await withInstitute(this.db, tenantId, async (tx) => {
        await lockInstitute(tx, tenantId);
        return work(tx);
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw nameTaken();
      throw error;
    }
  }
}
