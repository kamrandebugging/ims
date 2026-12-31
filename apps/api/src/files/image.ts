import type { ImageType } from '@ims/contracts';

export interface ImageFacts {
  contentType: ImageType;
  width: number;
  height: number;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** What the bytes really are, whatever the sender called them. Null: not an accepted image. */
export function readImage(bytes: Buffer): ImageFacts | null {
  return readPng(bytes) ?? readJpeg(bytes);
}

function readPng(bytes: Buffer): ImageFacts | null {
  // The signature, then always the header block with the size of the picture.
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG)) return null;
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
  return sized('image/png', bytes.readUInt32BE(16), bytes.readUInt32BE(20));
}

function readJpeg(bytes: Buffer): ImageFacts | null {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return null;
  // Blocks follow, each with a marker and its length, until the one with the size.
  let at = 2;
  while (at + 9 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) return sized('image/jpeg', bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5));
    // The picture data started without a size.
    if (marker === 0xda || marker === 0xd9) return null;
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

const sized = (contentType: ImageType, width: number, height: number): ImageFacts | null =>
  width > 0 && height > 0 ? { contentType, width, height } : null;
