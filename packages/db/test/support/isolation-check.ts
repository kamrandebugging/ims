import type { Prisma } from '../../src/index.js';

/**
 * Tables that hold no institute data. A new table without tenant_id fails the check
 * until it is added here on purpose.
 */
const SHARED_TABLES = [
  '_prisma_migrations',
  'users',
  // The list of rights, the same for every institute.
  'permissions',
  // Login data of a person. No institute owns it, and it is read before one is chosen.
  'auth_sessions',
  'authenticators',
  'login_codes',
  'password_resets',
  'refresh_tokens',
  'trusted_devices',
];

interface Table {
  name: string;
  column: 'id' | 'tenant_id' | null;
  enabled: boolean;
  forced: boolean;
  owned: boolean;
  extraRights: boolean;
  /** The permissive policies that apply to ims_app. PostgreSQL allows a row if any does. */
  policies: { using: string | null; check: string | null }[] | null;
}

/** Reads the database catalogue and names every table that does not keep institutes apart. */
export async function findIsolationProblems(tx: Prisma.TransactionClient): Promise<string[]> {
  const tables = await tx.$queryRaw<Table[]>`
    SELECT c.relname::text AS name,
      CASE
        WHEN c.relname = 'tenants' THEN 'id'
        WHEN EXISTS (SELECT FROM pg_attribute a
          WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
        THEN 'tenant_id'
      END AS "column",
      c.relrowsecurity AS enabled,
      c.relforcerowsecurity AS forced,
      pg_get_userbyid(c.relowner) = 'ims_app' AS owned,
      has_table_privilege('ims_app', c.oid, 'TRUNCATE, REFERENCES, TRIGGER') AS "extraRights",
      (SELECT json_agg(json_build_object(
          'using', pg_get_expr(p.polqual, p.polrelid),
          'check', pg_get_expr(p.polwithcheck, p.polrelid)))
        FROM pg_policy p
        WHERE p.polrelid = c.oid AND p.polpermissive
          AND (0 = ANY (p.polroles) OR 'ims_app'::regrole = ANY (p.polroles))) AS policies
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
    ORDER BY c.relname`;

  return tables.flatMap((table) => problemsOf(table).map((text) => `${table.name}: ${text}`));
}

function problemsOf(table: Table): string[] {
  const problems: string[] = [];
  if (table.owned) problems.push('is owned by the application user');
  if (table.extraRights)
    problems.push('gives the application user TRUNCATE, REFERENCES or TRIGGER');
  if (SHARED_TABLES.includes(table.name)) return problems;
  if (!table.column) return [...problems, 'has no tenant_id and is not listed as shared'];

  if (!table.enabled) problems.push('Row-Level Security is not enabled');
  if (!table.forced) problems.push('Row-Level Security is not forced');
  if (!table.policies) return [...problems, 'has no policy for the application user'];

  const rule = `(${table.column} = (current_setting('app.tenant_id'::text))::uuid)`;
  if (table.policies.some((p) => p.using !== rule || (p.check !== null && p.check !== rule))) {
    problems.push('has a policy that lets the application past the institute rule');
  }
  return problems;
}
