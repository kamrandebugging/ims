import { z } from 'zod';
import type { InstituteType } from './signup.js';

/** The languages of the product. See the frontend design. */
export const LOCALES = ['en', 'ur', 'ur-Latn'] as const;
export type Locale = (typeof LOCALES)[number];

const termSchema = z.object({ one: z.string(), many: z.string() });

/** The words that differ between the types. Every type has the same keys. */
export const termsSchema = z.object({
  /** The word for the menu and for a group of students in general. */
  group: termSchema,
  /** A row of "courses": an academy course, a school class or a college program. */
  course: termSchema,
  /** A row of "batches": a batch, a section or a semester. */
  batch: termSchema,
  /** What a student gets at the end. */
  finalDocument: termSchema,
});
export const localisedTermsSchema = z.object({
  en: termsSchema,
  ur: termsSchema,
  'ur-Latn': termsSchema,
});
export type Terms = z.infer<typeof termsSchema>;

const term = (one: string, many: string) => ({ one, many });

export const TERMS: Record<InstituteType, Record<Locale, Terms>> = {
  academy: {
    en: {
      group: term('Batch', 'Batches'),
      course: term('Course', 'Courses'),
      batch: term('Batch', 'Batches'),
      finalDocument: term('Certificate', 'Certificates'),
    },
    ur: {
      group: term('بیچ', 'بیچز'),
      course: term('کورس', 'کورسز'),
      batch: term('بیچ', 'بیچز'),
      finalDocument: term('سرٹیفکیٹ', 'سرٹیفکیٹس'),
    },
    'ur-Latn': {
      group: term('Batch', 'Batches'),
      course: term('Course', 'Courses'),
      batch: term('Batch', 'Batches'),
      finalDocument: term('Certificate', 'Certificates'),
    },
  },
  school: {
    en: {
      group: term('Class', 'Classes'),
      course: term('Class', 'Classes'),
      batch: term('Section', 'Sections'),
      finalDocument: term('Leaving certificate', 'Leaving certificates'),
    },
    ur: {
      group: term('کلاس', 'کلاسیں'),
      course: term('کلاس', 'کلاسیں'),
      batch: term('سیکشن', 'سیکشنز'),
      finalDocument: term('لیونگ سرٹیفکیٹ', 'لیونگ سرٹیفکیٹس'),
    },
    'ur-Latn': {
      group: term('Class', 'Classein'),
      course: term('Class', 'Classein'),
      batch: term('Section', 'Sections'),
      finalDocument: term('Leaving certificate', 'Leaving certificates'),
    },
  },
  college: {
    en: {
      group: term('Semester', 'Semesters'),
      course: term('Program', 'Programs'),
      batch: term('Semester', 'Semesters'),
      finalDocument: term('Transcript', 'Transcripts'),
    },
    ur: {
      group: term('سمسٹر', 'سمسٹرز'),
      course: term('پروگرام', 'پروگرامز'),
      batch: term('سمسٹر', 'سمسٹرز'),
      finalDocument: term('ٹرانسکرپٹ', 'ٹرانسکرپٹس'),
    },
    'ur-Latn': {
      group: term('Semester', 'Semesters'),
      course: term('Program', 'Programs'),
      batch: term('Semester', 'Semesters'),
      finalDocument: term('Transcript', 'Transcripts'),
    },
  },
};
