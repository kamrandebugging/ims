import { type AuditEntry, auditEntrySchema } from '@ims/contracts';
import { isDeepStrictEqual } from 'node:util';
import { maskText, maskValue } from './audit-mask.js';
import type { Prisma } from './generated/prisma/client.js';

type Values = Record<string, unknown>;

/** Set by the database on every write, so they say nothing about what a person changed. */
const BOOKKEEPING = ['createdAt', 'updatedAt'];

/** As the database will store it: dates as text, and money (bigint) as text. */
const plain = (values: Values): Values =>
  JSON.parse(
    JSON.stringify(values, (_, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    ),
  ) as Values;

const pick = (values: Values, names: string[]): Values =>
  Object.fromEntries(names.filter((name) => name in values).map((name) => [name, values[name]]));

/** Both sides of a change, cut down to the fields that differ. Null when none does. */
function changes(before?: Values, after?: Values) {
  const [old, now] = [before && plain(before), after && plain(after)];
  if (!old || !now) return { old, now };

  const changed = Object.keys(now).filter(
    (name) => !BOOKKEEPING.includes(name) && !isDeepStrictEqual(old[name], now[name]),
  );
  return changed.length > 0 ? { old: pick(old, changed), now: pick(now, changed) } : null;
}

/**
 * Writes one audit entry inside the transaction of the change, so both are stored or
 * neither is. The transaction must already have set app.tenant_id to the same
 * institute (withInstitute does). Pass the record as it was and as it is now; only the
 * fields that differ are kept. Secrets are removed and identity and phone numbers are
 * cut to the last 4 digits.
 *
 * Returns the entry id, or null when nothing differs and so nothing was written.
 */
export async function recordAudit(
  tx: Prisma.TransactionClient,
  entry: AuditEntry,
): Promise<string | null> {
  const { actor, before, after, ...rest } = auditEntrySchema.parse(entry);
  const changed = changes(before, after);
  if (!changed) return null;

  const saved = await tx.auditLog.create({
    data: {
      ...rest,
      reason: rest.reason && maskText(rest.reason),
      actorType: actor.type,
      actorUserId: actor.type === 'worker' ? null : actor.userId,
      // Masked after comparing, so that a changed password still shows as a change.
      oldValue: changed.old && (maskValue(changed.old) as Prisma.InputJsonObject),
      newValue: changed.now && (maskValue(changed.now) as Prisma.InputJsonObject),
    },
    select: { id: true },
  });
  return saved.id;
}
