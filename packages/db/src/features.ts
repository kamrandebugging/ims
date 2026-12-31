import {
  activeFeatures,
  type AuditEntry,
  type Feature,
  type InstituteType,
  type Plan,
  PLAN_FEATURES,
} from '@ims/contracts';
import { recordAudit } from './audit.js';
import type { Prisma } from './generated/prisma/client.js';

export interface InstituteFeatures {
  type: InstituteType;
  /** Switched on for the institute and included in its plan. */
  features: Feature[];
}

/** Read on every request, inside withInstitute, so a change applies on the next one. */
export async function findFeatures(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<InstituteFeatures> {
  const { type, plan } = await tx.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { type: true, plan: true },
  });
  const rows = await tx.tenantFeature.findMany({
    where: { tenantId, enabled: true },
    select: { feature: true },
  });
  return {
    type,
    features: activeFeatures(
      rows.map(({ feature }) => feature),
      PLAN_FEATURES[plan as Plan],
    ),
  };
}

/**
 * Switches a feature on or off and records it, inside withInstitute. The caller checks who
 * may do this.
 */
export async function setFeature(
  tx: Prisma.TransactionClient,
  change: Pick<AuditEntry, 'tenantId' | 'actor' | 'reason' | 'requestId'> & {
    feature: Feature;
    enabled: boolean;
  },
): Promise<void> {
  const { feature, enabled, tenantId, ...who } = change;
  const before = await tx.tenantFeature.findFirst({ where: { tenantId, feature } });
  await tx.tenantFeature.upsert({
    where: { tenantId_feature: { tenantId, feature } },
    create: { tenantId, feature, enabled },
    update: { enabled },
  });
  await recordAudit(tx, {
    ...who,
    tenantId,
    action: 'institute.set_feature',
    recordType: 'institute',
    recordId: tenantId,
    before: { [feature]: before?.enabled ?? false },
    after: { [feature]: enabled },
  });
}
