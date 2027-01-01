/**
 * Removes personal data and secrets from a log line. Every line passes through here,
 * so a module cannot forget it.
 */

const REMOVED = '[removed]';

/** Field names whose value is never written. */
const SECRET_FIELD =
  /pass(word|wd)|secret|token|otp|credential|authorization|cookie|salt|^keys$|(api|hash|merchant|gateway)[-_]?keys?|^pin$/i;

/** Field names that hold a phone number, whatever its format. */
const PHONE_FIELD = /phone|mobile|msisdn|whatsapp|contact_?(no|number)/i;

/** A login code is 4, 6 or 8 digits. Other values of "code" are error codes. */
const LOGIN_CODE = /^\d{4}(\d{2}){0,2}$/;

const SECRET_NAMES = 'password|passwd|pwd|secret|token|access_token|refresh_token|otp|code|pin';

const RULES: readonly (readonly [RegExp, string])[] = [
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/g, `$1 ${REMOVED}`],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, REMOVED],
  // The password inside a connection address.
  [/(\/\/[^/\s:@"]*:)[^/\s@"]+@/g, `$1${REMOVED}@`],
  [new RegExp(`\\b((?:${SECRET_NAMES})=)[^&\\s"',;]+`, 'gi'), `$1${REMOVED}`],
  // A body that was turned into text before it was logged.
  [
    new RegExp(`("(?:${SECRET_NAMES})"\\s*:\\s*)(?:"(?:[^"\\\\]|\\\\.)*"|\\d+)`, 'gi'),
    `$1"${REMOVED}"`,
  ],
  // Addresses whose last part is itself the key.
  [/(\/(?:invitations|calendar|pay)\/)[^/?\s"]+/g, `$1${REMOVED}`],
];

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const GAP = '[\\s.-]?';
const PHONE = [
  // Any country, written with "+".
  `\\+\\d{1,3}(?:[\\s.()-]{0,2}\\d){7,12}`,
  // Pakistani mobile: 0300 1234567, 92 300 1234567, 3001234567.
  `(?:(?:00)?92${GAP}|0)?\\(?3\\d{2}\\)?${GAP}\\d{3}${GAP}\\d{4}`,
  // Pakistani landline: 042-35761999, 0092 51 1112222.
  `(?:0092${GAP}|0)\\d{2,4}${GAP}\\d{6,8}`,
].join('|');
// UUIDs are matched first and kept, because their digits can look like a number.
const UUID_OR_PHONE = new RegExp(`(${UUID})|(?<!\\w)(?:${PHONE})(?!\\d)`, 'gi');

const maskPhone = (phone: string) => `[phone ***${phone.replaceAll(/\D/g, '').slice(-3)}]`;

export function cleanText(text: string): string {
  const withoutSecrets = RULES.reduce((result, [rule, to]) => result.replace(rule, to), text);
  return withoutSecrets.replace(UUID_OR_PHONE, (match, uuid: string | undefined) =>
    uuid ? match : maskPhone(match),
  );
}

/** Cleans a value that came out of JSON. */
export function clean(value: unknown, field = ''): unknown {
  if (SECRET_FIELD.test(field) && value !== null && typeof value !== 'boolean') return REMOVED;

  if (typeof value === 'string' || typeof value === 'number') {
    const text = String(value);
    if (field === 'code' && LOGIN_CODE.test(text)) return REMOVED;
    if (PHONE_FIELD.test(field) && text.replaceAll(/\D/g, '').length >= 7) return maskPhone(text);
    if (typeof value === 'number') return /^(92)?3\d{9}$/.test(text) ? maskPhone(text) : value;
    return cleanText(value);
  }
  if (Array.isArray(value)) return value.map((item) => clean(item, field));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [cleanText(key), clean(item, key)]),
    );
  }
  return value;
}

/** Cleans one finished JSON log line. */
export function cleanLine(line: string): string {
  return `${JSON.stringify(clean(JSON.parse(line)))}\n`;
}
