import { z } from 'zod';

/** The languages of the product, as in terms.ts. */
export const CONSENT_LANGUAGES = ['en', 'ur', 'ur-Latn'] as const;
export type ConsentLanguage = (typeof CONSENT_LANGUAGES)[number];

/** What a parent agrees to. The two are separate: one is needed, the other is a choice. */
export interface ConsentText {
  admission: string;
  whatsapp: string;
}

/**
 * Every text that a parent was ever shown. An application keeps the version and the
 * language, so what was accepted can be shown later. Never change or remove a version that
 * was in use: add a new one and make it current. A test compares the published texts.
 */
export const CONSENT_TEXTS: Record<string, Record<ConsentLanguage, ConsentText>> = {
  '2026-12-31': {
    en: {
      admission:
        "I am the child's parent or legal guardian. I agree that this institute may store and use the information and documents in this form to process the admission and, if the child is admitted, for education, attendance and fees. I can ask the institute to show, correct or delete this information.",
      whatsapp:
        'I agree to receive messages from this institute on WhatsApp about attendance, fees and notices. I can stop them at any time.',
    },
    ur: {
      admission:
        'میں بچے کا والد، والدہ یا قانونی سرپرست ہوں۔ میں اجازت دیتا/دیتی ہوں کہ یہ ادارہ اس فارم کی معلومات اور دستاویزات داخلے کی کارروائی کے لیے، اور داخلہ ملنے پر تعلیم، حاضری اور فیس کے لیے محفوظ اور استعمال کرے۔ میں ادارے سے یہ معلومات دیکھنے، درست کرنے یا حذف کرنے کا کہہ سکتا/سکتی ہوں۔',
      whatsapp:
        'میں اس ادارے سے حاضری، فیس اور اعلانات کے پیغامات واٹس ایپ پر حاصل کرنے کی اجازت دیتا/دیتی ہوں۔ میں یہ پیغامات کسی بھی وقت بند کروا سکتا/سکتی ہوں۔',
    },
    'ur-Latn': {
      admission:
        'Main bachay ka walid, walida ya qanooni sarparast hoon. Main ijazat deta/deti hoon ke yeh idara is form ki maloomat aur dastavezat dakhlay ki karwai ke liye, aur dakhla milne par taleem, hazri aur fees ke liye mehfooz aur istemal kare. Main idaray se yeh maloomat dekhne, durust karne ya hazf karne ka keh sakta/sakti hoon.',
      whatsapp:
        'Main is idaray se hazri, fees aur elanat ke paighamat WhatsApp par hasil karne ki ijazat deta/deti hoon. Main yeh paighamat kisi bhi waqt band karwa sakta/sakti hoon.',
    },
  },
};

export const CURRENT_CONSENT = '2026-12-31';

export const consentSchema = z.strictObject({
  /** The version that was on the screen. */
  version: z.string().max(20),
  language: z.enum(CONSENT_LANGUAGES),
  /** The parent must choose it. Never send true for a box that was already ticked. */
  accepted: z.literal(true),
  /** Separate, and "no" is a normal answer. */
  whatsapp: z.boolean(),
});

/** How the consent reached us. In the office a parent signs a form or says yes. */
export const CONSENT_METHODS = ['online_form', 'paper', 'spoken'] as const;

/** What was accepted, for the office. */
export const acceptedConsentSchema = z.object({
  version: z.string(),
  language: z.enum(CONSENT_LANGUAGES),
  /** The exact words that the guardian accepted. */
  text: z.string(),
  acceptedAt: z.iso.datetime(),
  method: z.enum(CONSENT_METHODS),
  whatsapp: z.object({
    accepted: z.boolean(),
    text: z.string(),
  }),
});

export type Consent = z.infer<typeof consentSchema>;
