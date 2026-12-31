import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CONSENT_LANGUAGES, CONSENT_TEXTS, consentSchema, CURRENT_CONSENT } from './index.js';

const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

describe('the consent texts', () => {
  it('are never changed after they were published', () => {
    // A failure here means that a published text was edited. Undo that and add a new version.
    expect(Object.entries(CONSENT_TEXTS).map(([name, texts]) => [name, digest(texts)])).toEqual([
      ['2026-12-31', '684d0fffdebd0534'],
    ]);
  });

  it('have every language in every version, and the current one exists', () => {
    expect(CONSENT_TEXTS[CURRENT_CONSENT]).toBeDefined();
    for (const texts of Object.values(CONSENT_TEXTS)) {
      expect(Object.keys(texts).sort()).toEqual([...CONSENT_LANGUAGES].sort());
      for (const { admission, whatsapp } of Object.values(texts)) {
        expect(admission.length).toBeGreaterThan(50);
        expect(whatsapp.length).toBeGreaterThan(50);
        expect(admission).not.toContain('WhatsApp');
      }
    }
  });
});

describe('a consent', () => {
  const given = { version: CURRENT_CONSENT, language: 'ur', accepted: true, whatsapp: false };

  it('is an active choice, and the choice about WhatsApp is always stated', () => {
    expect(consentSchema.safeParse(given).success).toBe(true);
    const unstated = { ...given, whatsapp: undefined };
    for (const wrong of [{ ...given, accepted: false }, { ...given, accepted: 'true' }, unstated]) {
      expect(consentSchema.safeParse(wrong).success).toBe(false);
    }
  });
});
