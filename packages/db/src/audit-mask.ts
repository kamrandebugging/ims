/**
 * Keeps the audit log from becoming a second copy of private data. Applied by
 * recordAudit to every value before it is saved.
 */

/** Never stored, under any field name that contains one of these. */
const SECRET =
  /password|passwd|passcode|secret|token|^keys$|salt|hash|credential|otp|(api|private|merchant|gateway)_?keys?|(login|verification|reset)_?code|^pin$/i;
/** CNIC, B-Form, passport and phone numbers: only the last 4 digits are stored. */
const PERSONAL = /cnic|b_?form|passport|identity|phone|mobile|whatsapp/i;

/** The same numbers where they were typed into another field, such as a note. */
const IN_TEXT = [
  /\b\d{5}-?\d{7}-?\d\b/g, // CNIC and B-Form
  /(?:\+92|\b0092|\b0)[\s-]?3\d{2}[\s-]?\d{7}\b/g, // Pakistani mobile number
  /\+92\d{9,10}\b/g,
];

const REMOVED = '[removed]';

const lastFour = (value: string) => `****${value.replace(/\D/g, '').slice(-4)}`;

export const maskText = (text: string): string =>
  IN_TEXT.reduce((result, pattern) => result.replace(pattern, lastFour), text);

export function maskValue(value: unknown, field = ''): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (SECRET.test(field)) return REMOVED;
  if (PERSONAL.test(field) && (typeof value === 'string' || typeof value === 'number')) {
    return /\d/.test(String(value)) ? lastFour(String(value)) : REMOVED;
  }
  if (typeof value === 'string') return maskText(value);
  if (Array.isArray(value)) return value.map((item) => maskValue(item, field));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [
        name,
        // Inside a personal field, for example "phones", every part is personal.
        maskValue(item, PERSONAL.test(field) ? field : name),
      ]),
    );
  }
  return value;
}
