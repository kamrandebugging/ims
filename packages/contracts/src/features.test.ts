import { describe, expect, it } from 'vitest';
import { activeFeatures, DEFAULT_FEATURES, FEATURES, PLAN_FEATURES } from './features.js';

describe('features', () => {
  it('fit the type of the institute', () => {
    expect(DEFAULT_FEATURES.academy).toContain('teacher_shares');
    expect(DEFAULT_FEATURES.academy).not.toContain('family_vouchers');
    expect(DEFAULT_FEATURES.school).toContain('family_vouchers');
    expect(DEFAULT_FEATURES.school).not.toContain('installments');
    expect(DEFAULT_FEATURES.college).toContain('installments');
  });

  it('are all in the trial', () => {
    expect(PLAN_FEATURES.trial).toEqual(FEATURES);
  });

  it('work only when they are switched on and in the plan', () => {
    expect(activeFeatures(['fees', 'reports', 'unknown'], ['fees', 'expenses'])).toEqual(['fees']);
  });
});
