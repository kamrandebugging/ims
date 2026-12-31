import { expect, it } from 'vitest';
import { jpeg, png } from '../testing/images.js';
import { readImage } from './image.js';

it('reads the kind and size of a picture from its bytes', () => {
  expect(readImage(png(120, 60))).toEqual({ contentType: 'image/png', width: 120, height: 60 });
  expect(readImage(jpeg(300, 200))).toEqual({ contentType: 'image/jpeg', width: 300, height: 200 });
});

it('allows filler bytes before a block of a JPEG', () => {
  const bytes = jpeg(30, 20);
  const filled = Buffer.concat([bytes.subarray(0, 2), Buffer.from([0xff]), bytes.subarray(2)]);
  expect(readImage(filled)).toMatchObject({ width: 30, height: 20 });
});

it.each([
  ['nothing', Buffer.alloc(0)],
  ['a page', Buffer.from('<!doctype html><script>alert(1)</script>'.padEnd(80))],
  ['a drawing with a script', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
  ['only the first bytes of a PNG', png(10, 10).subarray(0, 12)],
  ['a PNG without a header block', Buffer.concat([png(1, 1).subarray(0, 8), Buffer.alloc(40)])],
  ['a PNG without a size', png(0, 10)],
  ['a JPEG that ends early', jpeg(10, 10).subarray(0, 12)],
  ['a JPEG without a size', Buffer.from('ffd8ffda00080000000000000000', 'hex')],
  ['a JPEG with a broken block', Buffer.from('ffd8ffe000040000001111111111111111', 'hex')],
])('refuses %s', (_, bytes) => {
  expect(readImage(bytes)).toBeNull();
});
