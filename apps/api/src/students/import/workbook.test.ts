import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import writeExcel from 'write-excel-file/node';
import { assertSmallInside, readRows, template } from './workbook.js';

/** A zip with one packed part. */
function zipOf(content: Buffer): Buffer {
  const packed = deflateRawSync(content);
  const sizes = Buffer.alloc(12);
  sizes.writeUInt32LE(crc32(content), 0);
  sizes.writeUInt32LE(packed.length, 4);
  // Says that it is small, which is not true.
  sizes.writeUInt32LE(10, 8);
  const local = Buffer.alloc(31);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  sizes.copy(local, 14);
  local.writeUInt16LE(1, 26);
  local.write('a', 30);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(8, 10);
  sizes.copy(entry, 16);
  entry.writeUInt16LE(1, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(local.length + packed.length, 16);
  return Buffer.concat([local, packed, entry, Buffer.from('a'), end]);
}

describe('an Excel file', () => {
  it('is refused when it unpacks to far more than its size', () => {
    expect(() => assertSmallInside(zipOf(Buffer.alloc(1000)))).not.toThrow();
    const bomb = zipOf(Buffer.alloc(40 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(100_000);
    expect(() => assertSmallInside(bomb)).toThrow('Send the filled in template');
  });

  it('is refused when it is something else, cut off or too long', async () => {
    const real = await template();
    const long = await writeExcel([
      { data: [['Name'], ...Array.from({ length: 2001 }, () => ['x'])] },
    ]).toBuffer();
    for (const wrong of [
      Buffer.from('a,b,c'),
      real.subarray(0, 900),
      zipOf(Buffer.from('x')),
      long,
    ]) {
      await expect(readRows(wrong)).rejects.toThrow('Send the filled in template');
    }
  });

  it('keeps the row numbers of Excel when rows are empty', async () => {
    const file = await writeExcel([{ data: [['Name'], ['One'], [null], ['Two']] }]).toBuffer();
    expect(await readRows(file)).toEqual({
      headings: ['Name'],
      rows: [
        { row: 2, cells: ['One'] },
        { row: 4, cells: ['Two'] },
      ],
    });
  });
});
