import {
  changeableFields,
  GENDERS,
  GUARDIAN_RELATIONS,
  guardianFields,
  IMPORT_MESSAGES,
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
  studentNo: string;
  /** False when this person may not see that branch. */
  visible: boolean;
  guardianPhones: string[];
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
  otherChild?: boolean;
}
export interface CheckedRow {
  row: number;
  good: GoodRow | null;
  problems: ImportProblem[];
  duplicate: boolean;
  /** Waits for a person to say if it is the same child. */
  doubtful: boolean;
  admissionNumber: string | null;
}

const lower = z.string().toLowerCase();
const RULES: Record<ImportColumn, { schema: z.ZodType; message: string }> = {
  // Any text: markDuplicates looks for the student with it.
  admission_number: { schema: z.string(), message: IMPORT_MESSAGES.number_unknown },
  student_name: { schema: changeableFields.name, message: 'Write the full name.' },
  date_of_birth: { schema: changeableFields.dateOfBirth, message: IMPORT_MESSAGES.date_not_valid },
  gender: { schema: lower.pipe(z.enum(GENDERS)), message: `Write ${GENDERS.join(' or ')}.` },
  identity_number: { schema: changeableFields.identityNumber, message: 'Write the 13 digits.' },
  guardian_name: { schema: guardianFields.name, message: 'Write the full name.' },
  relation: {
    schema: lower.pipe(z.enum(GUARDIAN_RELATIONS)),
    message: `Write one of: ${GUARDIAN_RELATIONS.join(', ')}.`,
  },
  guardian_phone: { schema: z.string(), message: IMPORT_MESSAGES.phone_not_valid },
  guardian_email: { schema: guardianFields.email.unwrap(), message: 'Write a real email address.' },
  address: { schema: changeableFields.address, message: 'Write 3 to 300 letters.' },
  course: { schema: z.string().max(200), message: 'The name is too long.' },
  batch: { schema: z.string().max(200), message: 'The name is too long.' },
};

const KEYS: Record<ImportColumn, keyof GoodRow | 'admissionNumber'> = {
  admission_number: 'admissionNumber',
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
  // Templates from before the admission number still work.
  if (COLUMNS.some(({ name }, index) => at[index] === -1 && name !== 'admission_number')) {
    throw wrongColumns();
  }
  return rows.map(({ row, cells }) => {
    const problems: ImportProblem[] = [];
    const good: Record<string, unknown> = { row };
    COLUMNS.forEach(({ name, required }, index) => {
      const text = textOf(name, cells[at[index]!] ?? null);
      const report = (code: ImportProblem['code'], message: string) =>
        problems.push({ row, column: name as ImportProblem['column'], code, message });
      if (!text) {
        if (required) report('required', IMPORT_MESSAGES.required);
        return;
      }
      if (name === 'identity_number' && !collectIdentity) {
        report('identity_not_collected', IMPORT_MESSAGES.identity_not_collected);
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
      doubtful: false,
      admissionNumber: (good['admissionNumber'] as string | undefined)?.toUpperCase() ?? null,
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

/**
 * Finds students who are here already, or twice in the file. Changes the rows. A name can
 * be written in Urdu or in English, so a row with the birth date and guardian phone of a
 * student is a question. It could also be a twin.
 */
export function markDuplicates(
  rows: CheckedRow[],
  known: KnownStudent[],
  hashOf: (identityNumber: string) => string,
  answers: Map<number, boolean>,
): void {
  const here = Map.groupBy(known, ({ dateOfBirth }) => dateOfBirth);
  const numbers = new Map(known.map((one) => [one.identityHash, one]));
  const byNumber = new Map(known.map((one) => [one.studentNo, one]));
  const earlier = new Map<string, GoodRow[]>();
  const earlierNumbers = new Set<string>();
  for (const checked of rows) {
    const { good, admissionNumber } = checked;
    if (admissionNumber) {
      // The number decides. Whatever else is in the row does not matter any more.
      checked.problems = [];
      const one = byNumber.get(admissionNumber);
      if (one) alreadyHere(checked, one);
      else refuse(checked, null, 'not_valid', IMPORT_MESSAGES.number_unknown, 'number_unknown');
      continue;
    }
    if (!good) continue;
    const { studentName, dateOfBirth, identityNumber } = good;
    const hash = identityNumber ? hashOf(identityNumber) : null;
    const same = (other: { name: string }) => similarNames(studentName, other.name);
    const match =
      (hash ? numbers.get(hash) : undefined) ?? here.get(dateOfBirth)?.find((one) => same(one));
    const twice =
      (hash !== null && earlierNumbers.has(hash)) ||
      earlier.get(dateOfBirth)?.some((one) => same({ name: one.studentName }));
    if (match) {
      alreadyHere(checked, match);
      continue;
    }
    if (twice) {
      refuse(checked, null, 'twice_in_file', IMPORT_MESSAGES.twice_in_file);
      checked.duplicate = true;
      continue;
    }
    const maybe = here
      .get(dateOfBirth)
      ?.find(({ guardianPhones }) => guardianPhones.includes(good.guardianPhone));
    if (maybe) {
      const same = answers.get(checked.row);
      if (same === undefined) {
        refuse(checked, null, 'already_here', IMPORT_MESSAGES.maybe_here, 'maybe_here');
        const { studentNo, name, visible } = maybe;
        if (visible) checked.problems[0]!.match = { studentNo, name };
        checked.doubtful = true;
        continue;
      }
      if (same) {
        alreadyHere(checked, maybe);
        continue;
      }
      good.otherChild = true;
    }
    if (hash) earlierNumbers.add(hash);
    earlier.set(dateOfBirth, [...(earlier.get(dateOfBirth) ?? []), good]);
  }
}

function alreadyHere(checked: CheckedRow, { studentNo, visible }: KnownStudent): void {
  const number = visible ? ` The number is ${studentNo}.` : '';
  refuse(checked, null, 'already_here', IMPORT_MESSAGES.already_here + number);
  checked.duplicate = true;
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
    if (!batch) refuse(checked, 'batch', 'batch_unknown', IMPORT_MESSAGES.batch_unknown);
    else if (found.length > 1) {
      refuse(checked, 'batch', 'batch_not_clear', IMPORT_MESSAGES.batch_not_clear);
    } else if (free.get(batch.id)! < 1) {
      refuse(checked, 'batch', 'batch_full', IMPORT_MESSAGES.batch_full);
    } else {
      free.set(batch.id, free.get(batch.id)! - 1);
      good.batchId = batch.id;
    }
  }
}

function refuse(
  checked: CheckedRow,
  column: ImportProblem['column'],
  code: ImportProblem['code'],
  message: string,
  reason?: ImportProblem['reason'],
): void {
  checked.good = null;
  checked.problems.push({ row: checked.row, column, code, ...(reason && { reason }), message });
}
