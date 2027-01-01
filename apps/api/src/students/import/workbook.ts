import { inflateRawSync } from 'node:zlib';
import { IMPORT_LIMITS, type ImportColumn } from '@ims/contracts';
import { readSheet } from 'read-excel-file/node';
import writeExcel from 'write-excel-file/node';
import { fileNotReadable } from './errors.js';
import { COLUMNS } from './columns.js';

export type Cell = string | number | boolean | Date | null;
export interface SheetRow {
  /** As Excel shows it. */
  row: number;
  cells: Cell[];
}

const MAX_UNPACKED = 30 * 1024 * 1024;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;

/**
 * An Excel file is a zip. A small one can unpack to many gigabytes, so its parts are
 * unpacked here first with a limit, and the reader only gets a file that stays below it.
 */
export function assertSmallInside(zip: Buffer): void {
  const end = zip.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  if (end < 0 || end + 22 > zip.length) throw fileNotReadable();
  const parts = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  let left = MAX_UNPACKED;
  try {
    for (let part = 0; part < parts; part += 1) {
      if (zip.readUInt32LE(at) !== DIRECTORY_ENTRY) throw fileNotReadable();
      const method = zip.readUInt16LE(at + 10);
      const packed = zip.readUInt32LE(at + 20);
      const local = zip.readUInt32LE(at + 42);
      if (zip.readUInt32LE(local) !== LOCAL_HEADER) throw fileNotReadable();
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const content = zip.subarray(start, start + packed);
      // 8 is the only packing that Excel uses, and 0 is none.
      if (method !== 0 && method !== 8) throw fileNotReadable();
      left -= method === 0 ? packed : inflateRawSync(content, { maxOutputLength: left }).length;
      if (left <= 0) throw fileNotReadable();
      at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    }
  } catch {
    // Cut off, broken or too large inside.
    throw fileNotReadable();
  }
}

/** The headings and the filled rows of the first sheet. */
export async function readRows(file: Buffer): Promise<{ headings: string[]; rows: SheetRow[] }> {
  assertSmallInside(file);
  const [first, ...rest] = await readSheet(file).catch(() => {
    throw fileNotReadable();
  });
  const rows = rest
    .map((cells, index) => ({ row: index + 2, cells: cells }))
    .filter(({ cells }) => cells.some((cell) => cell !== null && cell !== ''));
  if (rows.length > IMPORT_LIMITS.maxRows) throw fileNotReadable();
  return { headings: (first ?? []).map((cell) => String(cell ?? '').trim()), rows };
}

const bold = (value: string) => ({ value, fontWeight: 'bold' as const });
const headings = COLUMNS.map(({ heading, required }) => bold(required ? `${heading} *` : heading));
const widths = COLUMNS.map(() => ({ width: 22 }));

/** The cells of one student. Identity numbers are never given out. */
export type ListedStudent = Partial<Record<ImportColumn, string | null>>;

/** Students with their numbers, in the form of the template, so it can be sent again. */
export function studentList(students: ListedStudent[]): Promise<Buffer> {
  // As text, so a name that starts with "=" is never a formula.
  const rows = students.map((one) => COLUMNS.map(({ name }) => one[name] ?? null));
  const data = [headings, ...rows];
  return writeExcel([{ sheet: 'Students', columns: widths, data, stickyRowsCount: 1 }]).toBuffer();
}

/** The file that the office fills in. */
export function template(): Promise<Buffer> {
  return writeExcel([
    // Text, so Excel does not drop the first zero of a phone number.
    { sheet: 'Students', columns: widths, data: [headings], stickyRowsCount: 1 },
    { sheet: 'Example', columns: widths, data: [headings, COLUMNS.map(({ example }) => example)] },
    {
      sheet: 'Instructions',
      columns: [{ width: 26 }, { width: 14 }, { width: 90 }],
      data: [
        ['Fill in the sheet "Students", one student in each row. Do not change the headings.'],
        [`One file can have ${IMPORT_LIMITS.maxRows} students. All of them join one branch.`],
        ['Check the file first. The check lists every problem with its row and saves nothing.'],
        [],
        [bold('Column'), bold('Needed'), bold('How to fill it in')],
        ...COLUMNS.map(({ heading, required, help }) => [heading, required ? 'Yes' : 'No', help]),
      ],
    },
  ]).toBuffer();
}
