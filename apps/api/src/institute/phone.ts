import { phoneOf } from '../auth/identifier.js';
import { invalidPhone } from './errors.js';

/** Refused here, so that a wrong number is an input error and not a database error. */
export function storedPhone(text: string): string {
  const number = phoneOf(text);
  if (!/^\+92\d{9,10}$/.test(number)) throw invalidPhone();
  return number;
}
