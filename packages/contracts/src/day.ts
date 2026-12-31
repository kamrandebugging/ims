/** Days in the calendar of Pakistan, written like 2027-01-31. */

const pakistan = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' });

export const today = (now = new Date()): string => pakistan.format(now);

/** How a date-only column of the database is read. */
export const dayOf = (date: Date): string => date.toISOString().slice(0, 10);
