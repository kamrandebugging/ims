import { describe, expect, it } from 'vitest';
import { INSTITUTE_TYPES } from './signup.js';
import { LOCALES, localisedTermsSchema, TERMS } from './terms.js';

describe('terms', () => {
  it.each([
    ['academy', 'Batch', 'بیچ'],
    ['school', 'Class', 'کلاس'],
    ['college', 'Semester', 'سمسٹر'],
  ] as const)('call a group of an %s "%s"', (type, english, urdu) => {
    expect(TERMS[type].en.group.one).toBe(english);
    expect(TERMS[type].ur.group.one).toBe(urdu);
    expect(TERMS[type]['ur-Latn'].group.one).toBe(english);
  });

  it.each(INSTITUTE_TYPES)('have the same keys for an %s, in the right letters', (type) => {
    expect(localisedTermsSchema.parse(TERMS[type])).toEqual(TERMS[type]);
    for (const locale of LOCALES) {
      const words = Object.values(TERMS[type][locale]).flatMap(({ one, many }) => [one, many]);
      const letters = locale === 'ur' ? /^[\u0600-\u06FF ]+$/ : /^[A-Za-z ]+$/;
      for (const word of words) expect(word).toMatch(letters);
    }
  });
});
