import { Inject, Injectable } from '@nestjs/common';
import {
  type Gateway,
  type GatewayList,
  gatewaySchema,
  type SaveMerchantAccount,
} from '@ims/contracts';
import { lockInstitute, type Prisma, PrismaClient, withInstitute } from '@ims/db';
import { MerchantKeys, PaymentProviders } from '@ims/server';
import { AuditTrail } from '../academics/audit-trail.js';
import { assertAllBranches } from '../access/branch-scope.js';
import { notFound } from '../auth/errors.js';
import type { Principal, RequestAccess } from '../session/principal.js';
import { merchantAccountTaken, merchantKeysWrong } from './errors.js';

type Row = Prisma.MerchantAccountGetPayload<object>;

/** The accounts of an institute at the payment gateways. The keys go in and never come out. */
@Injectable()
export class MerchantAccountsService {
  constructor(
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Inject(PaymentProviders) private readonly providers: PaymentProviders,
    @Inject(MerchantKeys) private readonly keys: MerchantKeys,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** Every gateway that can be used, also without an account. */
  async list({ tenantId }: Principal, access: RequestAccess): Promise<GatewayList> {
    assertAllBranches(access);
    const rows = await withInstitute(this.db, tenantId, (tx) =>
      tx.merchantAccount.findMany({ where: { tenantId } }),
    );
    return {
      data: this.providers.names.map((name) =>
        this.shown(name, rows.find(({ gateway }) => gateway === name) ?? null),
      ),
    };
  }

  /** A new account, or a change. Keys that are left out stay, for the same account only. */
  async save(
    principal: Principal,
    access: RequestAccess,
    gateway: string,
    { mode, merchantId, keys, status = 'active' }: SaveMerchantAccount,
  ): Promise<Gateway> {
    assertAllBranches(access);
    if (!this.providers.has(gateway)) throw notFound();
    const { tenantId } = principal;
    if (keys && !this.fits(gateway, keys)) throw merchantKeysWrong();
    try {
      return await withInstitute(this.db, tenantId, async (tx) => {
        await lockInstitute(tx, tenantId);
        const before = await tx.merchantAccount.findFirst({ where: { tenantId, gateway } });
        const same = before?.mode === mode && before.merchantId === merchantId;
        const keysSealed = keys ? this.keys.seal({ tenantId, gateway }, keys) : before?.keysSealed;
        if (!keysSealed || (!keys && !same)) throw merchantKeysWrong();

        const data = { mode, merchantId, status, keysSealed };
        const row = before
          ? await tx.merchantAccount.update({ where: { id: before.id, tenantId }, data })
          : await tx.merchantAccount.create({ data: { ...data, tenantId, gateway } });
        await this.audit.record(
          tx,
          principal,
          'merchant_account.save',
          row.id,
          // That the keys are new is worth knowing. What they are is not.
          { gateway, mode, merchantId, status, newCredentials: keys !== undefined },
          before
            ? { gateway, mode: before.mode, merchantId: before.merchantId, status: before.status }
            : undefined,
        );
        return this.shown(gateway, row);
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw merchantAccountTaken();
      throw error;
    }
  }

  /** Exactly the keys that the gateway needs. */
  private fits(gateway: string, keys: Record<string, string>): boolean {
    const names = this.providers.get(gateway).keyNames;
    return Object.keys(keys).length === names.length && names.every((name) => keys[name]);
  }

  private shown(gateway: string, row: Row | null): Gateway {
    return gatewaySchema.parse({
      gateway,
      keyNames: [...this.providers.get(gateway).keyNames],
      // The schema leaves out everything else of the row, so also the keys.
      account: row && { ...row, updatedAt: row.updatedAt.toISOString() },
    });
  }
}
