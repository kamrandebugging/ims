import { randomInt } from 'node:crypto';

/** A number for one test. Nothing in Pakistan starts with +920, so it is never a real one. */
export const newPhone = () => `+920${String(randomInt(1_000_000_000)).padStart(9, '0')}`;
