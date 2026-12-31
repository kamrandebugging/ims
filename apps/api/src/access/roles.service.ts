import { Inject, Injectable } from '@nestjs/common';
import {
  canGrant,
  DEFAULT_ROLES,
  type CreateRole,
  type Role,
  type RoleList,
  type RoleListQuery,
} from '@ims/contracts';
import { PrismaClient, recordAudit, withInstitute } from '@ims/db';
import { LogContext } from '@ims/server';
import type { Principal, RequestAccess } from '../session/principal.js';
import { cannotGrant, roleExists, roleTooWide } from './errors.js';

const FIELDS = {
  id: true,
  name: true,
  base: true,
  isSystem: true,
  permissions: {
    select: { permission: true, scope: true },
    orderBy: { permission: 'asc' },
  },
} as const;

@Injectable()
export class RolesService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(LogContext) private readonly logs: LogContext,
  ) {}

  async list({ tenantId }: Principal, { limit, cursor }: RoleListQuery): Promise<RoleList> {
    const found = await withInstitute(this.db, tenantId, (tx) =>
      tx.role.findMany({
        // Ids of version 7 are in the order of creation.
        where: { tenantId, ...(cursor && { id: { gt: cursor } }) },
        orderBy: { id: 'asc' },
        take: limit + 1,
        select: FIELDS,
      }),
    );
    const data = found.slice(0, limit) as Role[];
    const hasMore = found.length > limit;
    return { data, page: { nextCursor: hasMore ? data.at(-1)!.id : null, hasMore } };
  }

  async create(principal: Principal, access: RequestAccess, input: CreateRole): Promise<Role> {
    const { name, base, permissions } = input;
    if (!permissions.every((grant) => canGrant(access.permissions, grant))) throw cannotGrant();
    // A teacher logs in with a code by message, which is weaker than an authenticator app.
    if (
      base === 'teacher' &&
      !permissions.every((grant) => canGrant(DEFAULT_ROLES.teacher.grants, grant))
    ) {
      throw roleTooWide();
    }

    const { tenantId, userId } = principal;
    try {
      return await withInstitute(this.db, tenantId, async (tx) => {
        const role = (await tx.role.create({
          data: { tenantId, name, base, permissions: { create: permissions } },
          select: FIELDS,
        })) as Role;
        await recordAudit(tx, {
          tenantId,
          actor: { type: 'user', userId },
          action: 'role.create',
          recordType: 'role',
          recordId: role.id,
          after: { name, base, permissions },
          requestId: this.logs.requestId(),
        });
        return role;
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw roleExists();
      throw error;
    }
  }
}
