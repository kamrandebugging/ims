import type { PrismaClient } from './generated/prisma/client.js';

const DAY = 24 * 60 * 60 * 1000;
/** Kept for a day after it stopped working, to be able to look into a complaint. */
const KEEP = DAY;
/** No session lasts longer than 90 days. */
const OLDEST_SESSION = 91 * DAY;

/** Deletes codes, reset links, trusted devices and sessions that can no longer be used. */
export async function deleteOldLoginData(db: PrismaClient, now = new Date()): Promise<number> {
  const limit = new Date(now.getTime() - KEEP);
  const where = { expiresAt: { lt: limit } };
  const results = await Promise.all([
    db.loginCode.deleteMany({ where }),
    db.passwordReset.deleteMany({ where }),
    db.trustedDevice.deleteMany({ where }),
    // Their refresh tokens go with them.
    db.authSession.deleteMany({
      where: {
        OR: [
          { revokedAt: { lt: limit } },
          { createdAt: { lt: new Date(now.getTime() - OLDEST_SESSION) } },
        ],
      },
    }),
  ]);
  return results.reduce((total, { count }) => total + count, 0);
}
