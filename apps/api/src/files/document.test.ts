import { describe, expect, it } from 'vitest';
import { pdf, png } from '../testing/images.js';
import { readFile } from './document.js';

describe('the kind of a document', () => {
  it('is read from the bytes', () => {
    expect(readFile(png(30, 20))).toEqual({ contentType: 'image/png', pixels: 30 });
    expect(readFile(pdf())).toEqual({ contentType: 'application/pdf', pixels: 0 });
  });

  it.each([
    ['a web page', Buffer.from('<html>not a document</html>')],
    ['a PDF that was cut off', pdf().subarray(0, 40)],
    ['a page that mentions a PDF', Buffer.from('<html>%PDF-1.7 %%EOF</html>')],
    ['nothing', Buffer.alloc(0)],
  ])('is not accepted for %s', (_, bytes) => {
    expect(readFile(bytes)).toBeNull();
  });
});
