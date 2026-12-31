import { addDays, type AttendanceLock, today } from '@ims/contracts';
import type { RequestAccess } from '../session/principal.js';

/** A teacher can change a class until the end of the next day, and an admin always. */
export function lockOf(access: RequestAccess, date: string, saved: boolean): AttendanceLock {
  const teacherUntil = addDays(date, 1);
  const locked = today() > teacherUntil;
  return {
    teacherUntil,
    locked,
    canChange: !locked || access.scope === 'all',
    needsReason: locked && saved,
  };
}
