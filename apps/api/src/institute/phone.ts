import { phoneOf } from '../auth/identifier.js';
import { invalidPhone } from './errors.js';

/** For a list, where a wrong number is one problem of many. */
export function phoneOrNull(text: string): string | null {
  const number = phoneOf(text);
  return /^\+92\d{9,10}$/.test(number) ? number : null;
}

/** Refused here, so that a wrong number is an input error and not a database error. */
export function storedPhone(text: string): string {
  const number = phoneOrNull(text);
  if (!number) throw invalidPhone();
  return number;
}
