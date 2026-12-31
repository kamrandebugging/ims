import { Inject, Injectable } from '@nestjs/common';
import {
  type Branch,
  type BranchList,
  type BranchListQuery,
  branchSchema,
  type CreateBranch,
  type UpdateBranch,
} from '@ims/contracts';
import { lockInstitute, type Prisma, PrismaClient, recordAudit, withInstitute } from '@ims/db';
import { LogContext } from '@ims/server';
import { assertAllBranches, assertInBranch, branchScope } from '../access/branch-scope.js';
import { phoneOf } from '../auth/identifier.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { branchExists, invalidPhone, lastActiveBranch } from './errors.js';

@Injectable()
export class BranchesService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  /** The branches the person may see, inactive ones too. */
  async list(
    { tenantId }: Principal,
    access: RequestAccess,
    { limit, cursor, status }: BranchListQuery,
  ): Promise<BranchList> {
    const found = await withInstitute(this.db, tenantId, async (tx) => {
      const visible = await branchScope(tx, access);
      return tx.branch.findMany({
        where: {
          tenantId,
          ...(status && { status }),
          // Ids of version 7 are in the order of creation.
          ...((visible || cursor) && { id: { ...visible, ...(cursor && { gt: cursor }) } }),
        },
        orderBy: { id: 'asc' },
        take: limit + 1,
      });
    });
    const data = found.slice(0, limit).map((row) => branchSchema.parse(row));
    const hasMore = found.length > limit;
    return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
  }

  async create(principal: Principal, access: RequestAccess, input: CreateBranch): Promise<Branch> {
    assertAllBranches(access);
    const { tenantId } = principal;
    const data = stored(input);
    return this.write(tenantId, async (tx) => {
      const branch = branchSchema.parse(await tx.branch.create({ data: { ...data, tenantId } }));
      await this.audit(tx, principal, 'branch.create', branch);
      return branch;
    });
  }

  async update(
    principal: Principal,
    access: RequestAccess,
    id: string,
    input: UpdateBranch,
  ): Promise<Branch> {
    const { tenantId } = principal;
    const data = stored(input);
    return this.write(tenantId, async (tx) => {
      await lockInstitute(tx, tenantId);
      const found = await tx.branch.findFirst({ where: { tenantId, id } });
      const before = branchSchema.parse(
        assertInBranch(access, found && { ...found, branchId: id }),
      );

      if (before.status === 'active' && input.status === 'inactive') {
        const active = await tx.branch.findMany({ where: { tenantId, status: 'active' }, take: 2 });
        if (active.length < 2) throw lastActiveBranch();
      }
      const branch = branchSchema.parse(
        await tx.branch.update({ where: { tenantId_id: { tenantId, id } }, data }),
      );
      await this.audit(tx, principal, 'branch.update', branch, before);
      return branch;
    });
  }

  private async write<T>(tenantId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await withInstitute(this.db, tenantId, work);
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw branchExists();
      throw error;
    }
  }

  private audit(
    tx: Prisma.TransactionClient,
    { tenantId, userId }: Principal,
    action: string,
    after: Branch,
    before?: Branch,
  ) {
    return recordAudit(tx, {
      tenantId,
      actor: { type: 'user', userId },
      action,
      recordType: 'branch',
      recordId: after.id,
      ...(before && { before }),
      after,
      requestId: this.logs.requestId(),
    });
  }
}

/** The phone number in its stored form. An office may have a landline or a 111 number. */
function stored<T extends { phone?: string | null | undefined }>(input: T): T {
  if (!input.phone) return input;
  const phone = phoneOf(input.phone);
  if (!/^\+92\d{9,11}$/.test(phone)) throw invalidPhone();
  return { ...input, phone };
}
