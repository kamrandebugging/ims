import assert from 'node:assert/strict';
import { test } from 'node:test';
import { disallowedLicences, exceptionsFor } from './security-rules.mjs';

const entry = {
  tool: 'code',
  id: 'rule-1',
  reason: 'False alarm',
  until: '2027-03-01',
  approvedBy: 'Kamran',
};

test('an exception applies only to its own scan', () => {
  assert.deepEqual(exceptionsFor('code', [entry], '2027-03-01'), ['rule-1']);
  assert.deepEqual(exceptionsFor('images', [entry], '2027-01-01'), []);
});

test('an expired or incomplete exception fails every scan', () => {
  assert.throws(() => exceptionsFor('images', [entry], '2027-03-02'), /ended on/);
  for (const field of ['tool', 'id', 'reason', 'until', 'approvedBy']) {
    assert.throws(() => exceptionsFor('code', [{ ...entry, [field]: '' }], '2027-01-01'));
  }
});

test('copyleft licences are refused', () => {
  const report = {
    MIT: [{ name: 'a' }],
    'GPL-3.0-only': [{ name: 'b' }],
    'AGPL-3.0-only': [{ name: 'c' }],
    Unknown: [{ name: 'd' }],
    '(MIT OR GPL-3.0-only)': [{ name: 'e' }],
    '(MIT AND GPL-3.0-only)': [{ name: 'f' }],
  };
  assert.deepEqual(disallowedLicences(report), [
    'b (GPL-3.0-only)',
    'c (AGPL-3.0-only)',
    'd (Unknown)',
    'f ((MIT AND GPL-3.0-only))',
  ]);
});

test('LGPL is accepted for the image library of Next.js only', () => {
  const report = {
    'Apache-2.0 AND LGPL-3.0-or-later': [{ name: '@img/sharp-win32-x64' }, { name: 'other' }],
  };
  assert.deepEqual(disallowedLicences(report), ['other (Apache-2.0 AND LGPL-3.0-or-later)']);
});
