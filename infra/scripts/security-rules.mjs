// The rules behind the security checks. See docs/ci.md.

const tools = ['secrets', 'dependencies', 'code', 'images'];

/**
 * Returns the exceptions for one scan. Every entry in security-exceptions.json needs a tool,
 * an id, a reason, an end date and the owner who approved it. A wrong or expired entry throws.
 */
export function exceptionsFor(tool, list, today = new Date().toISOString().slice(0, 10)) {
  for (const entry of list) {
    const problem =
      (!tools.includes(entry.tool) && `tool must be one of ${tools.join(', ')}`) ||
      (!entry.id?.trim() && 'id is missing') ||
      (!entry.reason?.trim() && 'reason is missing') ||
      (!entry.approvedBy?.trim() && 'approvedBy is missing') ||
      (!/^\d{4}-\d{2}-\d{2}$/.test(entry.until) && 'until must be a date: YYYY-MM-DD') ||
      (entry.until < today && `it ended on ${entry.until}`);
    if (problem) throw new Error(`Security exception "${entry.id}": ${problem}.`);
  }
  return list.filter((entry) => entry.tool === tool).map((entry) => entry.id);
}

/** Licences that may ship in a paid product without conditions on our own code. */
const allowed = new Set([
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC-BY-4.0',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'Python-2.0',
  'Unlicense',
]);

/**
 * libvips is the image library that Next.js uses. It is LGPL: it stays a separate library that
 * we do not change. Only these packages may carry that licence.
 */
const lgplPackages = /^@img\/sharp-/;

const isAllowed = (licence, name) =>
  licence
    .replace(/[()]/g, '')
    .split(/ OR /)
    .some((choice) =>
      choice
        .split(/ AND /)
        .every(
          (part) => allowed.has(part) || (part.startsWith('LGPL-') && lgplPackages.test(name)),
        ),
    );

/** Takes the output of "pnpm licenses list --json" and returns what is not allowed. */
export function disallowedLicences(report) {
  return Object.entries(report).flatMap(([licence, packages]) =>
    packages
      .filter((item) => !isAllowed(licence, item.name))
      .map((item) => `${item.name} (${licence})`),
  );
}
