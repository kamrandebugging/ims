import { describe, expect, it } from 'vitest';
import { clean, cleanLine, cleanText } from './clean.js';

// Invented numbers, written the ways people write them.
const phones = [
  '03001234567',
  '0300-1234567',
  '0300 1234567',
  '0300 123 4567',
  '+923001234567',
  '+92 300 1234567',
  '+92-300-1234567',
  '923001234567',
  '00923001234567',
  '3001234567',
  '042-35761999',
  '+44 20 7946 0958',
];

describe('phone numbers', () => {
  it.each(phones)('masks %s inside a sentence', (phone) => {
    const last = phone.replaceAll(/\D/g, '').slice(-3);
    expect(cleanText(`Message to ${phone} failed`)).toBe(`Message to [phone ***${last}] failed`);
  });

  it('masks every number in one line', () => {
    const text = cleanText('03001234567, 03007654321 and +923211112222');
    expect(text).toBe('[phone ***567], [phone ***321] and [phone ***222]');
  });

  it('masks a number in an address, in text around it and as a field name', () => {
    expect(cleanText('/api/v1/students?search=03001234567')).not.toContain('1234567');
    expect(cleanText('phone:03001234567.')).toBe('phone:[phone ***567].');
    expect(JSON.stringify(clean({ '03001234567': 'sent' }))).not.toContain('1234567');
  });

  it('masks a phone field in any format, and a mobile stored as a number', () => {
    expect(clean({ phone: '0 3 0 0 1 2 3 4 5 6 7', to: 923001234567 })).toEqual({
      phone: '[phone ***567]',
      to: '[phone ***567]',
    });
    expect(clean({ guardianPhone: 3001234567, phoneVerified: true, mobile: null })).toEqual({
      guardianPhone: '[phone ***567]',
      phoneVerified: true,
      mobile: null,
    });
  });

  it.each([
    'Invoice INV-2041 for 250000 paisa',
    'At 2026-12-30T00:14:52.123Z',
    'Request 12345678-1234-1234-1234-123456789012',
    'Student A-0012 in batch 2026',
    'Port 6432 answered in 1500 ms',
  ])('leaves "%s" alone', (text) => {
    expect(cleanText(text)).toBe(text);
  });
});

describe('secrets', () => {
  it('removes secret fields at any depth', () => {
    const result = clean({
      headers: { authorization: 'Bearer abc', cookie: 'sid=1', 'set-cookie': ['a=1'] },
      body: [{ password: 'p', newPassword: 'n', refreshToken: 't', otp: 123456, pin: '1111' }],
      apiKey: 'k',
      clientSecret: 's',
    });
    expect(JSON.stringify(result)).not.toMatch(/abc|sid=|a=1|"p"|"n"|"t"|123456|1111|"k"|"s"/);
  });

  it('removes a login code but keeps error codes', () => {
    expect(clean({ code: '482913' })).toEqual({ code: '[removed]' });
    expect(clean({ code: 4829 })).toEqual({ code: '[removed]' });
    expect(clean({ code: 'INVALID_INPUT' })).toEqual({ code: 'INVALID_INPUT' });
    expect(clean({ code: '23505' })).toEqual({ code: '23505' });
  });

  it.each([
    ['Authorization was Bearer abcdef123456', 'abcdef123456'],
    ['token eyJhbGci.eyJzdWIi.sig-1_2', 'eyJhbGci'],
    ['postgresql://ims_app:hunter2@db:5432/ims', 'hunter2'],
    ['/reset?token=abc123&x=1', 'abc123'],
    ['Body {"password":"hunter2","code":482913}', 'hunter2'],
    ['Body {"password":"hunter2","code":482913}', '482913'],
    ['POST /api/v1/invitations/s3cr3t-value/accept', 's3cr3t-value'],
    ['GET /api/v1/calendar/abcdef.ics', 'abcdef'],
    ['POST /api/v1/pay/s3cr3t-value/attempts', 's3cr3t-value'],
  ])('removes the secret from "%s"', (text, secret) => {
    expect(cleanText(text)).not.toContain(secret);
    expect(cleanText(text)).toContain('[removed]');
  });
});

it('keeps a log line valid JSON', () => {
  const line = cleanLine(JSON.stringify({ level: 30, msg: 'Called 03001234567', n: [1, null] }));
  expect(JSON.parse(line)).toEqual({ level: 30, msg: 'Called [phone ***567]', n: [1, null] });
  expect(line.endsWith('\n')).toBe(true);
});

describe('the keys of a payment gateway', () => {
  it('are never written, whatever their names are', () => {
    const line = clean({
      keys: { salt: 'abc', store: 'def' },
      hashKey: 'ghi',
      merchantKeys: 'jkl',
    });
    expect(JSON.stringify(line)).not.toMatch(/abc|def|ghi|jkl/);
  });
});
