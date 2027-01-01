import { describe, expect, it } from 'vitest';
import { maskText, maskValue } from './audit-mask.js';

// All made up. No phone number starts with +920 and no CNIC starts with 00000.
describe('masking before an audit entry is saved', () => {
  it.each([
    'password',
    'passwordHash',
    'password_hash',
    'refreshToken',
    'clientSecret',
    'integritySalt',
    'hashKey',
    'apiKey',
    'gateway_keys',
    'keys',
    'merchantKey',
    'otp',
    'loginCode',
    'pin',
  ])('removes %s completely', (field) => {
    expect(maskValue({ [field]: 'fake-secret-value' })).toEqual({ [field]: '[removed]' });
  });

  it.each([
    ['cnic', '00000-1234567-8', '****5678'],
    ['fatherCnic', '0000012345678', '****5678'],
    ['bForm', '00000-7654321-0', '****3210'],
    ['b_form_no', '0000076543210', '****3210'],
    ['passportNumber', 'AB1234567', '****4567'],
    ['phone', '+920000001234', '****1234'],
    ['guardianMobile', '03000001234', '****1234'],
  ])('keeps the last 4 digits of %s', (field, value, shown) => {
    expect(maskValue({ [field]: value })).toEqual({ [field]: shown });
  });

  it('looks inside lists and objects', () => {
    expect(
      maskValue({
        guardians: [{ name: 'Demo Parent', phone: '+920000001234' }],
        phones: { home: '+920000005678' },
        login: { token: 'abc', attempts: 3 },
      }),
    ).toEqual({
      guardians: [{ name: 'Demo Parent', phone: '****1234' }],
      phones: { home: '****5678' },
      login: { token: '[removed]', attempts: 3 },
    });
  });

  it.each([
    ['CNIC is 00000-1234567-8 now', 'CNIC is ****5678 now'],
    ['call 0300 0001234', 'call ****1234'],
    ['call +92-300-0001234.', 'call ****1234.'],
    ['on +920000009999', 'on ****9999'],
  ])('finds a number typed into a text: %s', (text, shown) => {
    expect(maskText(text)).toBe(shown);
  });

  it('leaves ordinary values alone', () => {
    const ordinary = {
      name: 'Demo Student',
      amount: '250000',
      passed: true,
      rollNumber: '2026-001',
      code: 'PHY-9',
      key: 'theme',
      note: null,
      date: '2026-12-31T10:00:00.000Z',
      id: '01900000-0000-7000-8000-000000000001',
      count: 3,
      phone: null,
    };

    expect(maskValue(ordinary)).toEqual(ordinary);
  });
});
