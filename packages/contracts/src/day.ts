/** Days in the calendar of Pakistan, written like 2027-01-31. */

const pakistan = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' });

export const today = (now = new Date()): string => pakistan.format(now);

/** How a date-only column of the database is read. */
export const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

/** The day some days later, or earlier with a number below zero. */
export function addDays(day: string, days: number): string {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + days);
  return dayOf(date);
}
