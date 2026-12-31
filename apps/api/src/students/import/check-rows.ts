import {
  changeableFields,
  GENDERS,
  GUARDIAN_RELATIONS,
  guardianFields,
  type ImportColumn,
  type ImportProblem,
} from '@ims/contracts';
import { z } from 'zod';
import { similarNames } from '../../admissions/names.js';
import { phoneOrNull } from '../../institute/phone.js';
import { COLUMNS } from './columns.js';
import { wrongColumns } from './errors.js';
import type { Cell, SheetRow } from './workbook.js';

export interface KnownStudent {
  name: string;
  dateOfBirth: string;
  identityHash: string | null;
  /** Null when this person may not see that branch. */
  studentNo: string | null;
}
export interface KnownBatch {
  id: string;
  course: string;
  name: string;
  free: number;
}
/** What a row looks like when it is right. */
export interface GoodRow {
  row: number;
  studentName: string;
  dateOfBirth: string;
  gender?: (typeof GENDERS)[number];
  identityNumber?: string;
  guardianName: string;
  relation: (typeof GUARDIAN_RELATIONS)[number];
  guardianPhone: string;
  guardianEmail?: string;
  address?: string;
  course?: string;
  batch?: string;
  batchId?: string;
}
export interface CheckedRow {
  row: number;
  good: GoodRow | null;
  problems: ImportProblem[];
  duplicate: boolean;
}

const MESSAGES: Record<Exclude<ImportProblem['code'], 'not_valid'>, string> = {
  required: 'Fill in this field.',
  date_not_valid: 'Write a real date of birth, such as 25/04/2015.',
  phone_not_valid: 'Write a phone number in Pakistan, such as 0300 0000000.',
  identity_not_collected: 'This institute does not collect these numbers. Leave it empty.',
  batch_unknown: 'There is no active batch with this course and name in the branch.',
  batch_not_clear: 'More than one batch has this course and name. Add the student by hand.',
  batch_full: 'The batch has no free place for this student.',
  twice_in_file: 'The same student is in an earlier row.',
  already_here: 'This student is here already.',
};

const lower = z.string().toLowerCase();
const RULES: Record<ImportColumn, { schema: z.ZodType; message: string }> = {
  student_name: { schema: changeableFields.name, message: 'Write the full name.' },
  date_of_birth: { schema: changeableFields.dateOfBirth, message: MESSAGES.date_not_valid },
  gender: { schema: lower.pipe(z.enum(GENDERS)), message: `Write ${GENDERS.join(' or ')}.` },
  identity_number: { schema: changeableFields.identityNumber, message: 'Write the 13 digits.' },
  guardian_name: { schema: guardianFields.name, message: 'Write the full name.' },
  relation: {
    schema: lower.pipe(z.enum(GUARDIAN_RELATIONS)),
    message: `Write one of: ${GUARDIAN_RELATIONS.join(', ')}.`,
  },
  guardian_phone: { schema: z.string(), message: MESSAGES.phone_not_valid },
  guardian_email: { schema: guardianFields.email.unwrap(), message: 'Write a real email address.' },
  address: { schema: changeableFields.address, message: 'Write 3 to 300 letters.' },
  course: { schema: z.string().max(200), message: 'The name is too long.' },
  batch: { schema: z.string().max(200), message: 'The name is too long.' },
};

const KEYS: Record<ImportColumn, keyof GoodRow> = {
  student_name: 'studentName',
  date_of_birth: 'dateOfBirth',
  gender: 'gender',
  identity_number: 'identityNumber',
  guardian_name: 'guardianName',
  relation: 'relation',
  guardian_phone: 'guardianPhone',
  guardian_email: 'guardianEmail',
  address: 'address',
  course: 'course',
  batch: 'batch',
};

const plain = (heading: string) => heading.replace('*', '').trim().toLowerCase();

/** Reads the fields of every row, and says what is wrong with each. */
export function checkFields(
  headings: string[],
  rows: SheetRow[],
  collectIdentity: boolean,
): CheckedRow[] {
  const found = headings.map(plain);
  const at = COLUMNS.map(({ heading }) => found.indexOf(plain(heading)));
  if (at.includes(-1)) throw wrongColumns();
  return rows.map(({ row, cells }) => {
    const problems: ImportProblem[] = [];
    const good: Record<string, unknown> = { row };
    COLUMNS.forEach(({ name, required }, index) => {
      const text = textOf(name, cells[at[index]!] ?? null);
      const report = (code: ImportProblem['code'], message: string) =>
        problems.push({ row, column: name, code, message });
      if (!text) {
        if (required) report('required', MESSAGES.required);
        return;
      }
      if (name === 'identity_number' && !collectIdentity) {
        report('identity_not_collected', MESSAGES.identity_not_collected);
        return;
      }
      const { schema, message } = RULES[name];
      const value = name === 'guardian_phone' ? phoneOrNull(text) : schema.safeParse(text).data;
      if (value === null || value === undefined) report(codeOf(name), message);
      else good[KEYS[name]] = value;
    });
    return {
      row,
      good: problems.length > 0 ? null : (good as unknown as GoodRow),
      problems,
      duplicate: false,
    };
  });
}

const codeOf = (name: ImportColumn): ImportProblem['code'] =>
  name === 'date_of_birth'
    ? 'date_not_valid'
    : name === 'guardian_phone'
      ? 'phone_not_valid'
      : 'not_valid';

/** Excel keeps a number without its first zeros, and a date as a date. */
function textOf(name: ImportColumn, cell: Cell): string {
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  const text = String(cell ?? '').trim();
  if (name === 'date_of_birth') {
    const [, day, month, year] = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text) ?? [];
    return year ? `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}` : text;
  }
  if (typeof cell !== 'number') return text;
  if (name === 'guardian_phone' && text.length < 11) return `0${text}`;
  return name === 'identity_number' ? text.padStart(13, '0') : text;
}

/** Finds students who are here already, or twice in the file. Changes the rows. */
export function markDuplicates(
  rows: CheckedRow[],
  known: KnownStudent[],
  hashOf: (identityNumber: string) => string,
): void {
  const here = Map.groupBy(known, ({ dateOfBirth }) => dateOfBirth);
  const numbers = new Map(known.map((one) => [one.identityHash, one]));
  const earlier = new Map<string, GoodRow[]>();
  const earlierNumbers = new Set<string>();
  for (const checked of rows) {
    const { good } = checked;
    if (!good) continue;
    const { studentName, dateOfBirth, identityNumber } = good;
    const hash = identityNumber ? hashOf(identityNumber) : null;
    const same = (other: { name: string }) => similarNames(studentName, other.name);
    const match =
      (hash ? numbers.get(hash) : undefined) ?? here.get(dateOfBirth)?.find((one) => same(one));
    const twice =
      (hash !== null && earlierNumbers.has(hash)) ||
      earlier.get(dateOfBirth)?.some((one) => same({ name: one.studentName }));
    if (match || twice) {
      const code = match ? 'already_here' : 'twice_in_file';
      const number = match?.studentNo ? ` The number is ${match.studentNo}.` : '';
      refuse(checked, null, code, MESSAGES[code] + number);
      checked.duplicate = true;
      continue;
    }
    if (hash) earlierNumbers.add(hash);
    earlier.set(dateOfBirth, [...(earlier.get(dateOfBirth) ?? []), good]);
  }
}

/** Finds the batch of each row and counts its free places. Changes the rows. */
export function findBatches(rows: CheckedRow[], batches: KnownBatch[]): void {
  const keyOf = (course: string, batch: string) => `${course}\n${batch}`.toLowerCase();
  const byName = Map.groupBy(batches, ({ course, name }) => keyOf(course, name));
  const free = new Map(batches.map(({ id, free }) => [id, free]));
  for (const checked of rows) {
    const { good } = checked;
    if (!good || (!good.course && !good.batch)) continue;
    const found = byName.get(keyOf(good.course ?? '', good.batch ?? '')) ?? [];
    const [batch] = found;
    if (!batch) refuse(checked, 'batch', 'batch_unknown', MESSAGES.batch_unknown);
    else if (found.length > 1) {
      refuse(checked, 'batch', 'batch_not_clear', MESSAGES.batch_not_clear);
    } else if (free.get(batch.id)! < 1) {
      refuse(checked, 'batch', 'batch_full', MESSAGES.batch_full);
    } else {
      free.set(batch.id, free.get(batch.id)! - 1);
      good.batchId = batch.id;
    }
  }
}

function refuse(
  checked: CheckedRow,
  column: ImportColumn | null,
  code: ImportProblem['code'],
  message: string,
): void {
  checked.good = null;
  checked.problems.push({ row: checked.row, column, code, message });
}
