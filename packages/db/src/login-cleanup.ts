import type { PrismaClient } from './generated/prisma/client.js';

/** Kept for a day after it stopped working, to be able to look into a complaint. */
const KEEP_MILLISECONDS = 24 * 60 * 60 * 1000;

/** Deletes codes, reset links and trusted devices that can no longer be used. */
export async function deleteOldLoginData(db: PrismaClient, now = new Date()): Promise<number> {
  const where = { expiresAt: { lt: new Date(now.getTime() - KEEP_MILLISECONDS) } };
  const results = await Promise.all([
    db.loginCode.deleteMany({ where }),
    db.passwordReset.deleteMany({ where }),
    db.trustedDevice.deleteMany({ where }),
  ]);
  return results.reduce((total, { count }) => total + count, 0);
}
