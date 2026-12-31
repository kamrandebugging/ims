import type { DocumentType } from '@ims/contracts';
import { readImage } from './image.js';

/** What the bytes really are, with the longer side of a picture. Null: not accepted. */
export function readFile(bytes: Buffer): { contentType: DocumentType; pixels: number } | null {
  const image = readImage(bytes);
  if (image) return { contentType: image.contentType, pixels: Math.max(image.width, image.height) };
  // A PDF starts with its version and ends with a mark. Readers allow some bytes around them.
  const isPdf =
    /^%PDF-[12]\.\d/.test(bytes.toString('latin1', 0, 8)) &&
    bytes.subarray(-1024).includes('%%EOF');
  return isPdf ? { contentType: 'application/pdf', pixels: 0 } : null;
}
