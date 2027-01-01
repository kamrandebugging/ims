import type { PrismaClient } from './generated/prisma/client.js';

/**
 * The institute that sent an invitation link, before anybody is logged in. It reads as
 * ims_auth, which sees the row with this hash and nothing else.
 */
export async function findInvitingInstitute(
  db: PrismaClient,
  tokenHash: string,
): Promise<string | null> {
  return db.$transaction(async (tx) => {
    // Both end with the transaction.
    await tx.$executeRaw`SELECT set_config('app.link_hash', ${tokenHash}, true)`;
    await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
    const [found] = await tx.$queryRaw<{ tenantId: string }[]>`
      SELECT tenant_id AS "tenantId" FROM invitations WHERE token_hash = ${tokenHash}`;
    return found?.tenantId ?? null;
  });
}

/** The institute of a payment link, for a parent without a login. */
export async function findLinkedInstitute(
  db: PrismaClient,
  tokenHash: string,
): Promise<string | null> {
  return db.$transaction(async (tx) => {
    // Both end with the transaction.
    await tx.$executeRaw`SELECT set_config('app.link_hash', ${tokenHash}, true)`;
    await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
    const [found] = await tx.$queryRaw<{ tenantId: string }[]>`
      SELECT tenant_id AS "tenantId" FROM payment_links WHERE token_hash = ${tokenHash}`;
    return found?.tenantId ?? null;
  });
}

/**
 * The institute that a merchant number belongs to, for a callback of a gateway. The callback
 * is not checked yet: this only finds whose keys check it.
 */
export async function findMerchantInstitute(
  db: PrismaClient,
  gateway: string,
  merchantId: string,
): Promise<string | null> {
  return db.$transaction(async (tx) => {
    // All end with the transaction.
    await tx.$executeRaw`SELECT set_config('app.merchant_id', ${merchantId}, true), set_config('app.gateway', ${gateway}, true)`;
    await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
    const [found] = await tx.$queryRaw<{ tenantId: string }[]>`
      SELECT tenant_id AS "tenantId" FROM merchant_accounts
      WHERE gateway = ${gateway} AND merchant_id = ${merchantId}`;
    return found?.tenantId ?? null;
  });
}

/** No person: the other rule of ims_auth, about a person's own institutes, needs a value. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

/** The active institute with this web name, for a public form. */
export async function findInstituteBySlug(db: PrismaClient, slug: string): Promise<string | null> {
  return db.$transaction(async (tx) => {
    // All end with the transaction.
    await tx.$executeRaw`SELECT set_config('app.slug', ${slug}, true), set_config('app.user_id', ${NOBODY}, true)`;
    await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
    const [found] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM tenants WHERE slug = ${slug} AND status = 'active'`;
    return found?.id ?? null;
  });
}

/** The ids of all active institutes, for work that the worker does for each of them. */
export async function findActiveInstitutes(db: PrismaClient): Promise<string[]> {
  return db.$transaction(async (tx) => {
    // All end with the transaction.
    await tx.$executeRaw`SELECT set_config('app.scheduled_work', 'on', true), set_config('app.user_id', ${NOBODY}, true)`;
    await tx.$executeRaw`SET LOCAL ROLE ims_auth`;
    const found = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM tenants WHERE status = 'active' ORDER BY id`;
    return found.map(({ id }) => id);
  });
}
