import type { InstituteType } from './signup.js';

/** Every feature that can be switched on or off for an institute. Phase 1 only. */
export const FEATURES = [
  'admissions',
  'attendance',
  'messages',
  'fees',
  'installments',
  'family_vouchers',
  'online_payments',
  'expenses',
  'teacher_shares',
  'partner_shares',
  'parent_portal',
  'reports',
] as const;
export type Feature = (typeof FEATURES)[number];

const without = (...left: Feature[]) => FEATURES.filter((feature) => !left.includes(feature));

/**
 * What a new institute starts with. An academy pays teachers a percentage, a school bills
 * families by the month. The database adds the same list; a test compares the two.
 */
export const DEFAULT_FEATURES: Record<InstituteType, readonly Feature[]> = {
  academy: without('family_vouchers'),
  school: without('installments', 'teacher_shares'),
  college: without('family_vouchers', 'teacher_shares'),
};

/** What a plan includes. Story 27 adds the paid plans and their limits. */
export const PLAN_FEATURES = { trial: FEATURES } satisfies Record<string, readonly Feature[]>;
export type Plan = keyof typeof PLAN_FEATURES;

/** A feature works when the institute has it on and the plan includes it. */
export function activeFeatures(
  switchedOn: readonly string[],
  included: readonly Feature[],
): Feature[] {
  return FEATURES.filter((feature) => switchedOn.includes(feature) && included.includes(feature));
}
