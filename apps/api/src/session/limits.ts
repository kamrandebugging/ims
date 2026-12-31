import type { MembershipRole } from '@ims/db';

/** How long a login lasts, from the login design. */
export interface SessionLimits {
  idleSeconds: number;
  maxSeconds: number;
}

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

const OFFICE = { idleSeconds: 8 * HOUR, maxSeconds: 7 * DAY };
const TEACHER = { idleSeconds: 7 * DAY, maxSeconds: 30 * DAY };
const FAMILY = { idleSeconds: 30 * DAY, maxSeconds: 90 * DAY };

/** One login reaches all of these roles, so the shortest limits of any of them apply. */
export function limitsOf(roles: MembershipRole[]): SessionLimits {
  if (roles.some((role) => role === 'owner' || role === 'admin' || role === 'accountant')) {
    return OFFICE;
  }
  return roles.includes('teacher') ? TEACHER : FAMILY;
}
